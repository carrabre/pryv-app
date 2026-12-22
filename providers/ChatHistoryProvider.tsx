/**
 * Chat History Provider
 * Global chat history state management with automatic prefetching
 * Fetches chat history at app level so it's ready before user navigates to chat
 */

import React, { createContext, useContext, ReactNode, useCallback, useEffect } from 'react';
import { useChatHistory, UseChatHistoryReturn } from '@/hooks/useChatHistory';
import { useAccount } from '@/providers/AccountProvider';

type ChatHistoryContextValue = UseChatHistoryReturn;

const ChatHistoryContext = createContext<ChatHistoryContextValue | null>(null);

export function ChatHistoryProvider({ children }: { children: ReactNode }) {
  const {
    userHash,
    isAuthenticated,
    account,
    hasResolvedAuth,
    isWalletAutoConnecting,
    canSignAuthenticatedRequests,
    user,
  } = useAccount();
  const walletAddress = account?.address?.trim();

  useEffect(() => {
  }, []);

  const lastAuthKeyRef = React.useRef<string>('');
  useEffect(() => {
    const nextKey = [
      String(Boolean(account)),
      String(Boolean(userHash)),
      String(isAuthenticated),
    ].join('|');
    if (lastAuthKeyRef.current === nextKey) {
      return;
    }
    lastAuthKeyRef.current = nextKey;
  }, [account, isAuthenticated, userHash]);

  const signHistoryMessage = useCallback(
    (message: string) => {
      if (!account) {
        throw new Error('Wallet not connected');
      }
      return account.signMessage({ message });
    },
    [account]
  );
  
  // Fetch chat history at app level - always enabled when authenticated
  const chatHistoryData = useChatHistory(userHash || undefined, {
    walletAddress,
    signMessage: walletAddress ? signHistoryMessage : undefined,
  });
  const { fetchChatHistory } = chatHistoryData;
  const hasUserRecord = Boolean(user);
  
  // Auto-fetch chat history when user authenticates
  const lastPrefetchKeyRef = React.useRef<string>('');
  useEffect(() => {
    if (!isAuthenticated || !userHash) {
      lastPrefetchKeyRef.current = '';
      return;
    }

    // A new account activates encrypted chat on this first load, which needs its account record.
    if (!hasResolvedAuth || isWalletAutoConnecting || !hasUserRecord) {
      return;
    }

    const prefetchKey = `${userHash}:${walletAddress?.toLowerCase() || 'no-wallet'}:${String(
      canSignAuthenticatedRequests
    )}`;
    if (lastPrefetchKeyRef.current === prefetchKey) {
      return;
    }

    fetchChatHistory(userHash)
      .then(() => {
        lastPrefetchKeyRef.current = prefetchKey;
      })
      .catch((err) => {
      });
  }, [
    canSignAuthenticatedRequests,
    fetchChatHistory,
    hasResolvedAuth,
    hasUserRecord,
    isAuthenticated,
    isWalletAutoConnecting,
    userHash,
    walletAddress,
  ]);

  return (
    <ChatHistoryContext.Provider value={chatHistoryData}>
      {children}
    </ChatHistoryContext.Provider>
  );
}

export function useChatHistoryContext() {
  const context = useContext(ChatHistoryContext);
  if (!context) {
    throw new Error('useChatHistoryContext must be used within ChatHistoryProvider');
  }
  return context;
}
