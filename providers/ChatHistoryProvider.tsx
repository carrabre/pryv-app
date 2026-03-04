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
  const { userHash, isAuthenticated, account } = useAccount();
  const walletAddress = account?.address?.trim();

  useEffect(() => {
    console.log('🚀 [CHAT HISTORY PROVIDER] Mounted');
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
    console.log('🚀 [CHAT HISTORY PROVIDER] Auth state', {
      hasAccount: Boolean(account),
      hasUserHash: Boolean(userHash),
      isAuthenticated,
    });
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
  
  // Auto-fetch chat history when user authenticates
  const lastPrefetchKeyRef = React.useRef<string>('');
  useEffect(() => {
    if (!isAuthenticated || !userHash) {
      lastPrefetchKeyRef.current = '';
      return;
    }

    if (!walletAddress) {
      return;
    }

    const prefetchKey = `${userHash}:${walletAddress.toLowerCase()}`;
    if (lastPrefetchKeyRef.current === prefetchKey) {
      return;
    }

    console.log('📜 [CHAT HISTORY PROVIDER] Prefetching chat history');
    fetchChatHistory(userHash)
      .then(() => {
        lastPrefetchKeyRef.current = prefetchKey;
      })
      .catch((err) => {
        console.warn('⚠️ [CHAT HISTORY PROVIDER] Prefetch failed:', err);
      });
  }, [fetchChatHistory, isAuthenticated, userHash, walletAddress]);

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
