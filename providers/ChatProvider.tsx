import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAccount } from '@/providers/AccountProvider';
import { useChat, type ChatMessage, type UseChatReturn } from '@/hooks/useChat';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';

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
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { account, userHash } = useAccount();
  const {
    upsertLocalChat,
    cacheChatPiiParameters,
    cacheMessagePiiSegments,
  } = useChatHistoryContext();

  const pendingTitlesRef = useRef<Record<string, string>>({});
  const [inFlightRequestId, setInFlightRequestId] = useState<string | null>(null);
  const [inFlightJobId, setInFlightJobId] = useState<string | null>(null);
  const identityKey = `${userHash || ''}:${account?.address?.toLowerCase() || ''}`;
  const identityKeyRef = useRef(identityKey);

  useEffect(() => {
    if (identityKeyRef.current === identityKey) {
      return;
    }

    identityKeyRef.current = identityKey;
    pendingTitlesRef.current = {};
    setInFlightRequestId(null);
    setInFlightJobId(null);
  }, [identityKey]);

  const registerPendingTitle = useCallback((chatId: string, title: string) => {
    if (!chatId) return;
    const trimmed = String(title ?? '').trim();
    if (!trimmed) return;
    pendingTitlesRef.current[chatId] = trimmed;
  }, []);

  const handleAssistantFinish = useCallback(
    (assistantMessage: ChatMessage, info?: { chatId: string }) => {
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
    },
    [cacheChatPiiParameters, cacheMessagePiiSegments, upsertLocalChat]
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
    onFinish: handleAssistantFinish,
    onRequestMeta: ({ requestId }) => {
      setInFlightRequestId(requestId);
      setInFlightJobId(null);
    },
    onJobMeta: ({ jobId }) => {
      if (jobId) {
        setInFlightJobId(jobId);
      }
    },
  });

  const streamingChatId =
    chat.status === 'streaming' || chat.status === 'submitted' ? chat.chatId : null;

  const value: ChatContextValue = useMemo(
    () => ({
      ...chat,
      streamingChatId,
      registerPendingTitle,
      inFlightRequestId,
      inFlightJobId,
    }),
    [chat, inFlightJobId, inFlightRequestId, registerPendingTitle, streamingChatId]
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

