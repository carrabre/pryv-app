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
  isPlaceholder?: boolean;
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

const toMilliseconds = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }

  // Backends sometimes return seconds instead of milliseconds
  return value >= 1e12 ? value : value * 1000;
};

const pickTimestampValue = (record: any, keys: string[]): unknown => {
  for (const key of keys) {
    if (record && key in record) {
      const value = record[key];
      if (value !== null && value !== undefined) {
        return value;
      }
    }
  }
  return undefined;
};

const normalizeTimestamp = (value: unknown): number => {
  if (typeof value === 'number') {
    return toMilliseconds(value);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return 0;
    }

    if (/^\d+$/.test(trimmed)) {
      return toMilliseconds(Number(trimmed));
    }

    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  return 0;
};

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

      const historyArray = Array.isArray(data) ? data : [];

      const normalizedHistory: ChatSummary[] = historyArray.map((chat: any) => {
        const createdSource = pickTimestampValue(chat, ['createdAt', 'created_at', 'created']);
        const updatedSource = pickTimestampValue(chat, [
          'updatedAt',
          'updated_at',
          'updated',
          'lastMessageAt',
          'last_message_at',
        ]);

        const createdAt = normalizeTimestamp(createdSource);
        const updatedAt = normalizeTimestamp(updatedSource ?? createdSource);

        return {
          id: String(chat.id),
          title: typeof chat.title === 'string' ? chat.title : '',
          createdAt,
          updatedAt,
        };
      });

      // Ensure newest chats appear at the top
      const sortedHistory = [...normalizedHistory].sort((a, b) => {
        const aTimestamp = a.updatedAt || a.createdAt || 0;
        const bTimestamp = b.updatedAt || b.createdAt || 0;
        return bTimestamp - aTimestamp;
      });

      setChatHistory(sortedHistory);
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
