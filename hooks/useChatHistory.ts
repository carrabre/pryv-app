/**
 * Chat History Hook
 * Manages fetching chat history and individual chats from server
 */

import { useState, useCallback, useRef } from 'react';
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
  fetchChatHistory: (userId: string, options?: { force?: boolean }) => Promise<void>;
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
  const historyRequestRef = useRef<Promise<void> | null>(null);
  const lastFetchedUserRef = useRef<string | null>(null);
  const lastFetchedAtRef = useRef<number>(0);
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const retryDelaysMs = [0, 600, 1800];
  const minFetchIntervalMs = 4000;

  const fetchChatHistory = useCallback(async (uid: string, options?: { force?: boolean }) => {
    if (!uid) return;

    const force = options?.force === true;
    const now = Date.now();

    if (
      !force &&
      lastFetchedUserRef.current === uid &&
      now - lastFetchedAtRef.current < minFetchIntervalMs
    ) {
      console.log('ℹ️  [CHAT HISTORY] Recently fetched, skipping duplicate request');
      return;
    }

    if (historyRequestRef.current) {
      console.log('ℹ️  [CHAT HISTORY] Fetch already in progress, reusing promise');
      return historyRequestRef.current;
    }

    const url = buildTeeEnclaveUrl('/chat-history');
    if (!url) {
      setError('TEE enclave URL not configured');
      return;
    }

    const urlWithParams = new URL(url);
    urlWithParams.searchParams.set('userId', uid);

    const requestPromise = (async () => {
      setIsLoading(true);
      setError(null);

      let lastError: Error | null = null;

      for (const delay of retryDelaysMs) {
        if (delay) {
          await sleep(delay);
        }

        try {
          console.log('📜 [CHAT HISTORY] Fetching chat history');
          console.log('📜 [CHAT HISTORY] User ID (hashed):', uid);
          console.log('📜 [CHAT HISTORY] Request URL:', urlWithParams.toString());

          const res = await fetch(urlWithParams.toString(), {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
          });

          const responseText = await res.text();

          if (!res.ok) {
            const transient = res.status === 429 || res.status >= 500;
            const errorMessage = `Failed to load chat history (${res.status})`;
            console.error('❌ [CHAT HISTORY] Server returned error:', {
              status: res.status,
              textPreview: responseText.substring(0, 200),
            });

            if (transient) {
              lastError = new Error(errorMessage);
              continue;
            }
            throw new Error(errorMessage);
          }

          let data: any;
          try {
            data = JSON.parse(responseText);
          } catch {
            throw new Error('Chat history response was not valid JSON');
          }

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

          lastFetchedUserRef.current = uid;
          lastFetchedAtRef.current = Date.now();
          setChatHistory(sortedHistory);
          setError(null);
          return;
        } catch (err: any) {
          lastError = err instanceof Error ? err : new Error('Failed to load chat history');
        }
      }

      setChatHistory([]);
      if (lastError) {
        setError(lastError.message);
        throw lastError;
      } else {
        setError('Failed to load chat history');
        throw new Error('Failed to load chat history');
      }
    })().finally(() => {
      historyRequestRef.current = null;
      setIsLoading(false);
    });

    historyRequestRef.current = requestPromise;
    return requestPromise;
  }, [minFetchIntervalMs, retryDelaysMs, sleep]);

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

      const responseText = await res.text();

      if (!res.ok) {
        const transient = res.status === 429 || res.status >= 500;
        console.error('❌ [CHAT HISTORY] Server returned error:', {
          status: res.status,
          textPreview: responseText.substring(0, 200),
        });
        if (transient) {
          throw new Error(`Retryable chat fetch error (${res.status})`);
        }
        throw new Error(`Failed to load chat (${res.status})`);
      }

      let data: any;
      try {
        data = JSON.parse(responseText);
      } catch {
        throw new Error('Chat response was not valid JSON');
      }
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
      await fetchChatHistory(userId, { force: true });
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
