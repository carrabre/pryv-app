import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAccount } from '@/providers/AccountProvider';
import { useChat, type ChatMessage, type UseChatReturn } from '@/hooks/useChat';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { StorageApiError } from '@/lib/chat/accountKeys';
import { createHistoryTitleFromMessages } from '@/lib/chat/encryptedV2';
import { CHAT_SAVE_FAILED, type PromptFailureInfo } from '@/utils/promptFailure';
import {
  clearPendingPromptRequestsForUser,
  getLatestPendingPromptRequest,
  getPendingPromptRequestForChat,
  loadPendingPromptRequests,
  patchPendingPromptRequest,
  removePendingPromptRequest,
  upsertPendingPromptRequest,
  type PendingPromptRequest,
} from '@/utils/pendingPromptRequests';

// Waits between attempts to save a finished answer. An encrypted chat is stored only by this app, so
// one storage error must not lose it.
const SAVE_RETRY_DELAYS_MS = [1500, 5000];
const isWorthRetrying = (error: unknown) =>
  !(error instanceof StorageApiError) || error.status === 429 || error.status >= 500;

const dedupeMessagesById = (messages: ChatMessage[]) => {
  const map = new Map<string, ChatMessage>();
  messages.forEach((message) => {
    map.set(message.id, message);
  });
  return Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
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
  // Stops the prompt in flight and drops every pending request, before "Delete all chats".
  abandonAllPromptWork: () => Promise<void>;
  markPendingRequestFailed: (
    requestId: string,
    failure: string | PromptFailureInfo
  ) => Promise<void>;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { account, userHash, canSignAuthenticatedRequests } = useAccount();
  const {
    chatHistory,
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
  const chatHistoryRef = useRef(chatHistory);
  chatHistoryRef.current = chatHistory;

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
        if (cancelled || !publish(stored)) return;
        // A first question whose answer was interrupted is stored nowhere else. List its chat, so
        // that it can be opened after the app was closed: opening it continues the request.
        stored
          .filter((request) => !chatHistoryRef.current.some((chat) => chat.id === request.chatId))
          .forEach((request) => upsertLocalChat({
            id: request.chatId,
            title: request.title || 'New chat',
            createdAt: request.startedAt,
            updatedAt: request.updatedAt,
            isPlaceholder: true,
          }));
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
  }, [canSignAuthenticatedRequests, identityKey, publish, upsertLocalChat, userHash]);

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

      const priorMessages = info?.baseMessages ?? [];
      const hasPriorUserMessage = priorMessages.some(
        (message) => message.role === 'user' && message.content?.trim()
      );
      const title =
        (hasPriorUserMessage ? createHistoryTitleFromMessages(priorMessages) : undefined) ||
        pendingTitlesRef.current[finishedChatId] ||
        pendingRequestsRef.current.find((request) => request.requestId === info?.requestId)?.title ||
        'New chat';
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
          if (__DEV__) console.info('[ChatProvider] encrypted chat save started');
          const save = () => submittedUserMessage
            ? saveEncryptedChatSnapshot({
                userId: userHash,
                chatId: finishedChatId,
                baseMessages: info?.baseMessages ?? currentMessages,
                submittedUserMessage,
                completedAssistantMessage: assistantMessage,
                title,
                onlyAdds: Boolean(assistantMessage.metadata?.stoppedEarly),
              })
            : saveEncryptedChatSnapshot({
                userId: userHash,
                chatId: finishedChatId,
                messages: dedupeMessagesById([...currentMessages, assistantMessage]),
                title,
              });
          for (let attempt = 0; ; attempt += 1) {
            try {
              await save();
              break;
            } catch (error) {
              if (attempt >= SAVE_RETRY_DELAYS_MS.length || !isWorthRetrying(error)) throw error;
              await new Promise((resolve) => setTimeout(resolve, SAVE_RETRY_DELAYS_MS[attempt]));
            }
          }
          if (__DEV__) console.info('[ChatProvider] encrypted chat save completed');
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : 'Encrypted chat save verification failed.';
          if (__DEV__) console.warn('[ChatProvider] encrypted chat save failed');
          if (info?.requestId) {
            await markPendingRequestFailed(info.requestId, {
              userMessage: `This answer is not saved yet. Open this chat again to save it. ${message}`,
              rawMessage: message,
              code: CHAT_SAVE_FAILED,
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
    // Kept with the pending request, so a status read after a restart knows the prompt's key_id.
    // A request sealed before under another key, or under several, keeps none.
    onPromptSealed: ({ requestId, keyId, ts }) => {
      const existing = pendingRequestsRef.current.find((request) => request.requestId === requestId);
      const promptKeyId = existing?.promptTs && existing.promptKeyId !== keyId ? undefined : keyId;
      void patchPendingRequest(requestId, { promptKeyId, promptTs: ts }).catch(() => {});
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

  // Before "Delete all chats": nothing that completes or resumes later may upload a deleted
  // conversation again.
  const abandonAllPromptWork = useCallback(async () => {
    await chatRef.current?.stop();
    if (!userHash) return;
    try {
      await clearPendingPromptRequestsForUser(userHash);
    } finally {
      publish([]);
      setInFlightRequestId(null);
      setInFlightJobId(null);
    }
  }, [publish, userHash]);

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
      abandonAllPromptWork,
    }),
    [
      abandonAllPromptWork,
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
