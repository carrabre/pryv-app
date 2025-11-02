/**
 * Chat History Hook
 * Manages fetching chat history and individual chats from server
 */

import { useState, useCallback } from 'react';
import { buildTeeEnclaveUrl } from '@/constants/api';

export interface ChatSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  createdAt: number;
}

export interface ChatPayload {
  messages: ChatMessage[];
  piiParameters: Record<string, string>;
}

export interface UseChatHistoryReturn {
  chatHistory: ChatSummary[];
  isLoading: boolean;
  error: string | null;
  fetchChatHistory: (userId: string) => Promise<void>;
  fetchChat: (userId: string, chatId: string) => Promise<ChatPayload | null>;
  refreshHistory: () => Promise<void>;
}

export function useChatHistory(userId?: string): UseChatHistoryReturn {
  const [chatHistory, setChatHistory] = useState<ChatSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchChatHistory = useCallback(async (uid: string) => {
    setIsLoading(true);
    setError(null);

    try {
      const url = buildTeeEnclaveUrl('/chat-history');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const urlWithParams = new URL(url);
      urlWithParams.searchParams.set('userId', uid);

      console.log('📜 [CHAT HISTORY] Fetching chat history');
      console.log('📜 [CHAT HISTORY] User ID (hashed):', uid);
      console.log('📜 [CHAT HISTORY] Request URL:', urlWithParams.toString());

      const res = await fetch(urlWithParams.toString(), {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!res.ok) {
        console.error('❌ [CHAT HISTORY] Server returned error:', res.status, res.statusText);
        throw new Error(`Failed to load chat history (${res.status})`);
      }

      const data = await res.json();
      console.log('✅ [CHAT HISTORY] Successfully loaded', data.length, 'chats');
      if (data.length > 0) {
        console.log('📜 [CHAT HISTORY] First chat:', data[0]);
      }
      setChatHistory(data as ChatSummary[]);
    } catch (err: any) {
      console.error('❌ [CHAT HISTORY] Error fetching chat history:', err);
      setError(err.message || 'Failed to load chat history');
      setChatHistory([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchChat = useCallback(async (uid: string, chatId: string): Promise<ChatPayload | null> => {
    try {
      const url = buildTeeEnclaveUrl('/chat');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const urlWithParams = new URL(url);
      urlWithParams.searchParams.set('userId', uid);
      urlWithParams.searchParams.set('chatId', chatId);

      console.log('💬 [CHAT HISTORY] Fetching individual chat');
      console.log('💬 [CHAT HISTORY] Chat ID:', chatId);
      console.log('💬 [CHAT HISTORY] User ID (hashed):', uid);
      console.log('💬 [CHAT HISTORY] Request URL:', urlWithParams.toString());

      const res = await fetch(urlWithParams.toString(), {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!res.ok) {
        console.error('❌ [CHAT HISTORY] Server returned error:', res.status, res.statusText);
        throw new Error(`Failed to load chat (${res.status})`);
      }

      const data = await res.json();
      console.log('✅ [CHAT HISTORY] Successfully loaded chat with', data.messages?.length || 0, 'messages');
      return data as ChatPayload;
    } catch (err: any) {
      console.error('❌ [CHAT HISTORY] Error fetching chat:', err);
      setError(err.message || 'Failed to load chat');
      return null;
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    if (userId) {
      await fetchChatHistory(userId);
    }
  }, [userId, fetchChatHistory]);

  return {
    chatHistory,
    isLoading,
    error,
    fetchChatHistory,
    fetchChat,
    refreshHistory,
  };
}

