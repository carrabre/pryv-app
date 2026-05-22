import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAccount } from '@/providers/AccountProvider';
import { useChat, type ChatMessage, type UseChatReturn } from '@/hooks/useChat';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import type { PromptFailureInfo } from '@/utils/promptFailure';
import {
  getLatestPendingPromptRequest,
  getPendingPromptRequestForChat,
  loadPendingPromptRequests,
  mergePendingPromptRequest,
  savePendingPromptRequests,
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
  const { account, userHash } = useAccount();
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
  const identityKey = `${userHash || ''}:${account?.address?.toLowerCase() || ''}`;
  const identityKeyRef = useRef(identityKey);
  const chatRef = useRef<UseChatReturn | null>(null);

  const writePendingRequests = useCallback(async (next: PendingPromptRequest[]) => {
    pendingRequestsRef.current = next;
    setPendingRequests(next);
    await savePendingPromptRequests(next);
  }, []);

  useEffect(() => {
    pendingRequestsRef.current = pendingRequests;
  }, [pendingRequests]);

  useEffect(() => {
    if (identityKeyRef.current === identityKey) {
      return;
    }

    identityKeyRef.current = identityKey;
    pendingTitlesRef.current = {};
    setInFlightRequestId(null);
    setInFlightJobId(null);
    pendingRequestsRef.current = [];
    setPendingRequests([]);
    setPendingRequestsReady(false);
  }, [identityKey]);

  useEffect(() => {
    let cancelled = false;

    const hydratePendingRequests = async () => {
      if (!userHash) {
        pendingRequestsRef.current = [];
        setPendingRequests([]);
        setPendingRequestsReady(true);
        return;
      }

      setPendingRequestsReady(false);
      const stored = await loadPendingPromptRequests();
      if (cancelled) {
        return;
      }

      const scoped = stored.filter((request) => request.userId === userHash);
      pendingRequestsRef.current = scoped;
      setPendingRequests(scoped);
      setPendingRequestsReady(true);
    };

    void hydratePendingRequests();

    return () => {
      cancelled = true;
    };
  }, [identityKey, userHash]);

  const trackPendingRequest = useCallback(
    async (request: Omit<PendingPromptRequest, 'updatedAt'>) => {
      const nextRequest = mergePendingPromptRequest(undefined, request);
      const next = pendingRequestsRef.current.filter(
        (entry) => entry.requestId !== nextRequest.requestId
      );
      next.push(nextRequest);
      await writePendingRequests(next);
      setInFlightRequestId(nextRequest.requestId);
      setInFlightJobId(nextRequest.jobId || null);
      return nextRequest;
    },
    [writePendingRequests]
  );

  const patchPendingRequest = useCallback(
    async (requestId: string, patch: Partial<PendingPromptRequest>) => {
      const existing = pendingRequestsRef.current.find(
        (request) => request.requestId === requestId
      );
      if (!existing) {
        return null;
      }

      const nextRequest = mergePendingPromptRequest(existing, {
        ...existing,
        ...patch,
      });
      const next = pendingRequestsRef.current.map((request) =>
        request.requestId === requestId ? nextRequest : request
      );
      await writePendingRequests(next);
      if (requestId === inFlightRequestId || !inFlightRequestId) {
        setInFlightRequestId(nextRequest.requestId);
        setInFlightJobId(nextRequest.jobId || null);
      }
      return nextRequest;
    },
    [inFlightRequestId, writePendingRequests]
  );

  const clearPendingRequest = useCallback(
    async (requestId: string) => {
      const next = pendingRequestsRef.current.filter(
        (request) => request.requestId !== requestId
      );
      await writePendingRequests(next);
      if (inFlightRequestId === requestId) {
        setInFlightRequestId(null);
        setInFlightJobId(null);
      }
    },
    [inFlightRequestId, writePendingRequests]
  );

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
        });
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
