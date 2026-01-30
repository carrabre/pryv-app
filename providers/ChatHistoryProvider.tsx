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

  useEffect(() => {
    console.log('🚀 [CHAT HISTORY PROVIDER] Mounted', {
      hasAccount: Boolean(account),
      hasUserHash: Boolean(userHash),
      isAuthenticated,
    });
  }, [account, userHash, isAuthenticated]);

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
    walletAddress: account?.address,
    signMessage: signHistoryMessage,
  });
  
  // Auto-fetch chat history when user authenticates
  useEffect(() => {
    if (isAuthenticated && userHash) {
      console.log('📜 [CHAT HISTORY PROVIDER] User authenticated, prefetching chat history');
      chatHistoryData.fetchChatHistory(userHash);
    }
  }, [isAuthenticated, userHash]);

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

