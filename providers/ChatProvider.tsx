import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAccount } from '@/providers/AccountProvider';
import { useChat, type ChatMessage, type UseChatReturn } from '@/hooks/useChat';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import type { PromptFailureInfo } from '@/utils/promptFailure';
import {
  getLatestPendingPromptRequest,
  getPendingPromptRequestForChat,
  loadPendingPromptRequests,
  patchPendingPromptRequest,
  removePendingPromptRequest,
  upsertPendingPromptRequest,
  type PendingPromptRequest,
} from '@/utils/pendingPromptRequests';

const dedupeMessagesById = (messages: ChatMessage[]) => {
  const map = new Map<string, ChatMessage>();
  messages.forEach((message) => {
    map.set(message.id, message);
  });
  return Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
};

const shortDebugId = (value?: string | null): string | undefined => {
  if (!value) {
    return undefined;
  }
  return value.length > 12 ? `${value.slice(0, 8)}...${value.slice(-4)}` : value;
};

export interface ChatContextValue extends UseChatReturn {
  /**
   * Convenience for showing a “streaming” indicator in chat lists.
   * Derived from `status` + `chatId`.
   */
  streamingChatId: string | null;
  /**
   * Persist the optimistic title for a chat while a request is in-flight.
   * This allows background completion to update history even if the ChatScreen unmounts.
   */
  registerPendingTitle: (chatId: string, title: string) => void;
  /**
   * Correlation metadata for in-flight requests (for background/resume debugging).
   */
  inFlightRequestId: string | null;
  inFlightJobId: string | null;
  pendingRequests: PendingPromptRequest[];
  pendingRequestsReady: boolean;
  pendingStorageError: string | null;
  latestPendingRequest: PendingPromptRequest | null;
  trackPendingRequest: (
    request: Omit<PendingPromptRequest, 'updatedAt'>
  ) => Promise<PendingPromptRequest>;
  patchPendingRequest: (
    requestId: string,
    patch: Partial<PendingPromptRequest>
  ) => Promise<PendingPromptRequest | null>;
  clearPendingRequest: (requestId: string) => Promise<void>;
  clearPendingRequestForChat: (chatId: string) => Promise<void>;
  getPendingRequestForChat: (
    chatId: string,
    options?: { includeFailed?: boolean }
  ) => PendingPromptRequest | undefined;
  markPendingRequestFailed: (
    requestId: string,
    failure: string | PromptFailureInfo
  ) => Promise<void>;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { account, userHash, canSignAuthenticatedRequests } = useAccount();
  const {
    upsertLocalChat,
    cacheChatPiiParameters,
    cacheMessagePiiSegments,
    saveEncryptedChatSnapshot,
    encryptedChatV2Enabled,
  } = useChatHistoryContext();

  const pendingTitlesRef = useRef<Record<string, string>>({});
  const pendingRequestsRef = useRef<PendingPromptRequest[]>([]);
  const [inFlightRequestId, setInFlightRequestId] = useState<string | null>(null);
  const [inFlightJobId, setInFlightJobId] = useState<string | null>(null);
  const [pendingRequests, setPendingRequests] = useState<PendingPromptRequest[]>([]);
  const [pendingRequestsReady, setPendingRequestsReady] = useState(false);
  const [pendingStorageError, setPendingStorageError] = useState<string | null>(null);
  const storageFailure = 'Retry storage is unavailable. Unlock your device and reopen the chat to retry.';
  const identityKey = `${userHash || ''}:${account?.address?.toLowerCase() || ''}`;
  const identityKeyRef = useRef(identityKey);
  const chatRef = useRef<UseChatReturn | null>(null);

  const publish = useCallback((next: PendingPromptRequest[]) => {
    if (identityKey !== identityKeyRef.current) return false;
    pendingRequestsRef.current = next;
    setPendingRequests(next);
    setPendingStorageError(null);
    setPendingRequestsReady(true);
    return true;
  }, [identityKey]);

  useLayoutEffect(() => {
    identityKeyRef.current = identityKey;
    pendingTitlesRef.current = {};
    setInFlightRequestId(null);
    setInFlightJobId(null);
    pendingRequestsRef.current = [];
    setPendingRequests([]);
    setPendingStorageError(null);
    setPendingRequestsReady(false);
    let cancelled = false;

    async function hydrate() {
      if (!userHash || !canSignAuthenticatedRequests) {
        setPendingRequestsReady(!userHash);
        return;
      }
      try {
        const stored = await loadPendingPromptRequests(userHash);
        if (!cancelled) publish(stored);
      } catch {
        if (!cancelled) {
          setPendingStorageError(storageFailure);
          setPendingRequestsReady(false);
        }
      }
    }
    void hydrate();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void hydrate();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [canSignAuthenticatedRequests, identityKey, publish, userHash]);

  const trackPendingRequest = useCallback(
    async (request: Omit<PendingPromptRequest, 'updatedAt'>) => {
      if (!canSignAuthenticatedRequests || request.userId !== userHash || identityKey !== identityKeyRef.current) {
        throw new Error('Account changed. Reopen the chat before sending.');
      }
      let next: PendingPromptRequest[];
      try {
        next = await upsertPendingPromptRequest(request);
      } catch {
        if (identityKey === identityKeyRef.current) setPendingStorageError(storageFailure);
        throw new Error(storageFailure);
      }
      if (!publish(next)) throw new Error('Account changed before submission.');
      const saved = next.find((entry) => entry.requestId === request.requestId);
      if (!saved) throw new Error('Unable to save the pending request.');
      setInFlightRequestId(saved.requestId);
      setInFlightJobId(saved.jobId || null);
      return saved;
    }, [canSignAuthenticatedRequests, identityKey, publish, userHash]
  );

  const patchPendingRequest = useCallback(
    async (requestId: string, patch: Partial<PendingPromptRequest>) => {
      if (!userHash || identityKey !== identityKeyRef.current) return null;
      try {
        const next = await patchPendingPromptRequest(userHash, requestId, patch);
        if (!publish(next)) return null;
        const saved = next.find((entry) => entry.requestId === requestId);
        if (saved && (requestId === inFlightRequestId || !inFlightRequestId)) {
          setInFlightRequestId(requestId);
          setInFlightJobId(saved.jobId || null);
        }
        return saved ?? null;
      } catch {
        if (identityKey === identityKeyRef.current) setPendingStorageError(storageFailure);
        return null;
      }
    }, [userHash, identityKey, publish, inFlightRequestId]
  );

  const clearPendingRequest = useCallback(async (requestId: string) => {
    if (!userHash || identityKey !== identityKeyRef.current) return;
    try {
      const next = await removePendingPromptRequest(userHash, requestId);
      if (publish(next) && inFlightRequestId === requestId) {
        setInFlightRequestId(null);
        setInFlightJobId(null);
      }
    } catch {
      if (identityKey === identityKeyRef.current) setPendingStorageError(storageFailure);
    }
  }, [userHash, identityKey, publish, inFlightRequestId]);

  const clearPendingRequestForChat = useCallback(
    async (chatId: string) => {
      const latestForChat = getPendingPromptRequestForChat(
        pendingRequestsRef.current,
        userHash || undefined,
        chatId,
        { includeFailed: true }
      );
      if (!latestForChat) {
        return;
      }
      await clearPendingRequest(latestForChat.requestId);
    },
    [clearPendingRequest, userHash]
  );

  const markPendingRequestFailed = useCallback(
    async (requestId: string, failure: string | PromptFailureInfo) => {
      const normalizedFailure =
        typeof failure === 'string'
          ? { userMessage: failure, rawMessage: failure }
          : failure;
      await patchPendingRequest(requestId, {
        status: 'failed',
        lastError: normalizedFailure.userMessage,
        errorInfo: normalizedFailure,
        retryCount:
          (pendingRequestsRef.current.find((request) => request.requestId === requestId)
            ?.retryCount || 0) + 1,
      });
    },
    [patchPendingRequest]
  );

  const getPendingRequestForChat = useCallback(
    (chatId: string, options?: { includeFailed?: boolean }) =>
      getPendingPromptRequestForChat(
        pendingRequestsRef.current,
        userHash || undefined,
        chatId,
        options
      ),
    [userHash]
  );

  const registerPendingTitle = useCallback((chatId: string, title: string) => {
    if (!chatId) return;
    const trimmed = String(title ?? '').trim();
    if (!trimmed) return;
    pendingTitlesRef.current[chatId] = trimmed;
  }, []);

  const handleAssistantFinish = useCallback(
    async (
      assistantMessage: ChatMessage,
      info?: {
        chatId: string;
        requestId?: string;
        submittedUserMessage?: ChatMessage;
        baseMessages?: ChatMessage[];
      }
    ) => {
      const finishedChatId = info?.chatId;
      if (!finishedChatId) return;

      const title = pendingTitlesRef.current[finishedChatId] || 'New chat';
      upsertLocalChat({
        id: finishedChatId,
        title,
        updatedAt: assistantMessage?.createdAt ?? Date.now(),
        isPlaceholder: false,
      });

      if (assistantMessage?.metadata?.piiSegments?.length) {
        cacheMessagePiiSegments(
          finishedChatId,
          assistantMessage.id,
          assistantMessage.metadata.piiSegments
        );
      }

      if (assistantMessage?.metadata?.piiParameters) {
        cacheChatPiiParameters(finishedChatId, assistantMessage.metadata.piiParameters);
      }

      if (encryptedChatV2Enabled && userHash) {
        const currentMessages = chatRef.current?.messages || [];
        const submittedUserMessage =
          info?.submittedUserMessage ||
          currentMessages
            .filter((message) => message.role === 'user')
            .sort((a, b) => b.createdAt - a.createdAt)[0];

        try {
          console.info('[ChatProvider] encrypted chat save started', {
            requestId: shortDebugId(info?.requestId),
            chatId: shortDebugId(finishedChatId),
            userId: shortDebugId(userHash),
            assistantMessageId: shortDebugId(assistantMessage?.id),
          });
          if (submittedUserMessage) {
            await saveEncryptedChatSnapshot({
              userId: userHash,
              chatId: finishedChatId,
              baseMessages: info?.baseMessages ?? currentMessages,
              submittedUserMessage,
              completedAssistantMessage: assistantMessage,
              title,
            });
          } else {
            const nextMessages = dedupeMessagesById([...currentMessages, assistantMessage]);
            await saveEncryptedChatSnapshot({
              userId: userHash,
              chatId: finishedChatId,
              messages: nextMessages,
              title,
            });
          }
          console.info('[ChatProvider] encrypted chat save completed', {
            requestId: shortDebugId(info?.requestId),
            chatId: shortDebugId(finishedChatId),
            userId: shortDebugId(userHash),
          });
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : 'Encrypted chat save verification failed.';
          console.warn('[ChatProvider] encrypted chat save failed', {
            requestId: shortDebugId(info?.requestId),
            chatId: shortDebugId(finishedChatId),
            userId: shortDebugId(userHash),
            message,
          });
          if (info?.requestId) {
            await markPendingRequestFailed(info.requestId, {
              userMessage: message,
              rawMessage: message,
            });
          }
          return;
        }
      }

      await clearPendingRequestForChat(finishedChatId);
      setInFlightRequestId(null);
      setInFlightJobId(null);
    },
    [
      cacheChatPiiParameters,
      cacheMessagePiiSegments,
      clearPendingRequestForChat,
      encryptedChatV2Enabled,
      markPendingRequestFailed,
      saveEncryptedChatSnapshot,
      upsertLocalChat,
      userHash,
    ]
  );

  const signPromptMessage = useCallback(
    (message: string) => {
      if (!account?.signMessage) {
        throw new Error('Wallet not connected');
      }
      return account.signMessage({ message });
    },
    [account]
  );

  const chat = useChat({
    userId: userHash || undefined,
    walletAddress: account?.address,
    signMessage: account?.signMessage ? signPromptMessage : undefined,
    encryptedChatV2Enabled,
    onFinish: handleAssistantFinish,
    onRequestMeta: ({ requestId, chatId }) => {
      setInFlightRequestId(requestId);
      setInFlightJobId(null);
      const existing = pendingRequestsRef.current.find(
        (request) => request.requestId === requestId
      );
      if (existing) {
        void patchPendingRequest(requestId, { status: 'submitted' });
      } else if (userHash) {
        void trackPendingRequest({
          requestId,
          userId: userHash,
          chatId,
          startedAt: Date.now(),
          status: 'submitted',
        }).catch(() => {});
      }
    },
    onJobMeta: ({ requestId, jobId, assistantMessageId }) => {
      if (jobId) {
        setInFlightJobId(jobId);
      }
      const existing = pendingRequestsRef.current.find(
        (request) => request.requestId === requestId
      );
      void patchPendingRequest(requestId, {
        status: existing?.requestMode === 'async' ? 'accepted' : 'streaming',
        jobId,
        assistantMessageId,
      });
    },
  });
  useEffect(() => {
    chatRef.current = chat;
  }, [chat]);

  const streamingChatId =
    chat.status === 'streaming' || chat.status === 'submitted' ? chat.chatId : null;

  const latestPendingRequest = useMemo(
    () =>
      getLatestPendingPromptRequest(pendingRequests, userHash || undefined, {
        includeFailed: true,
      }) || null,
    [pendingRequests, userHash]
  );

  const value: ChatContextValue = useMemo(
    () => ({
      ...chat,
      streamingChatId,
      registerPendingTitle,
      inFlightRequestId,
      inFlightJobId,
      pendingRequests,
      pendingRequestsReady,
      pendingStorageError,
      latestPendingRequest,
      trackPendingRequest,
      patchPendingRequest,
      clearPendingRequest,
      clearPendingRequestForChat,
      getPendingRequestForChat,
      markPendingRequestFailed,
    }),
    [
      chat,
      clearPendingRequest,
      clearPendingRequestForChat,
      getPendingRequestForChat,
      inFlightJobId,
      inFlightRequestId,
      latestPendingRequest,
      markPendingRequestFailed,
      patchPendingRequest,
      pendingRequests,
      pendingRequestsReady,
      pendingStorageError,
      registerPendingTitle,
      streamingChatId,
      trackPendingRequest,
    ]
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChatContext() {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    throw new Error('useChatContext must be used within ChatProvider');
  }
  return ctx;
}
