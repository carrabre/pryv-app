/**
 * Chat History Provider
 * Global chat history state management with automatic prefetching
 * Fetches chat history at app level so it's ready before user navigates to chat
 */

import React, { createContext, useContext, ReactNode, useEffect } from 'react';
import { useChatHistory, UseChatHistoryReturn } from '@/hooks/useChatHistory';
import { useAccount } from '@/providers/AccountProvider';

type ChatHistoryContextValue = UseChatHistoryReturn;

const ChatHistoryContext = createContext<ChatHistoryContextValue | null>(null);

export function ChatHistoryProvider({ children }: { children: ReactNode }) {
  const { userHash, isAuthenticated } = useAccount();
  
  // Fetch chat history at app level - always enabled when authenticated
  const chatHistoryData = useChatHistory(userHash || undefined);
  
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

