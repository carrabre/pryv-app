/**
 * Chat History Hook
 * Manages fetching chat history and individual chats from server
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { buildTeeEnclaveUrl } from '@/constants/api';
import {
  attachWalletQueryAuth,
  buildAuthMessage,
  buildWalletAuthHeaders,
} from '@/utils/api';
import type { PiiSegment } from '@/utils/piiSegments';
import { diagLog } from '@/utils/diagnostics';

export interface ChatSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  isPinned?: boolean;
  pinnedAt?: number | null;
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
  title?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface UseChatHistoryReturn {
  chatHistory: ChatSummary[];
  isLoading: boolean;
  error: string | null;
  fetchChatHistory: (userId: string, options?: { force?: boolean }) => Promise<void>;
  fetchChat: (userId: string, chatId: string) => Promise<ChatPayload | null>;
  setChatPinned: (userId: string, chatId: string, pinned: boolean) => Promise<PinResult>;
  deleteChat: (userId: string, chatId: string) => Promise<void>;
  deleteAllChats: (userId: string) => Promise<void>;
  refreshHistory: () => Promise<void>;
  upsertLocalChat: (chat: Partial<ChatSummary> & { id: string }) => void;
  updateLocalChatTitle: (chatId: string, title: string) => void;
  cacheChatPiiParameters: (chatId: string, params?: Record<string, string>) => void;
  cacheMessagePiiSegments: (chatId: string, messageId: string, segments?: PiiSegment[]) => void;
  getCachedChatPiiParameters: (chatId: string) => Record<string, string> | undefined;
  getCachedMessagePiiSegments: (chatId: string, messageId: string) => PiiSegment[] | undefined;
}

const RETRY_DELAYS_MS = [0, 600, 1800];
const MIN_FETCH_INTERVAL_MS = 4000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface PinResult {
  chatId: string;
  isPinned: boolean;
  pinnedAt: number | null;
  pinnedCount: number;
  maxPinnedChats: number;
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

const sortChatHistory = (history: ChatSummary[]): ChatSummary[] => {
  return [...history].sort((a, b) => {
    const aPinned = Boolean(a.isPinned);
    const bPinned = Boolean(b.isPinned);
    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }

    if (aPinned && bPinned) {
      const aPinnedAt = a.pinnedAt ?? 0;
      const bPinnedAt = b.pinnedAt ?? 0;
      if (aPinnedAt !== bPinnedAt) {
        return bPinnedAt - aPinnedAt;
      }
    }

    const aTimestamp = a.updatedAt || a.createdAt || 0;
    const bTimestamp = b.updatedAt || b.createdAt || 0;
    return bTimestamp - aTimestamp;
  });
};

const mergeServerHistoryWithOptimistic = (
  serverHistory: ChatSummary[],
  existingHistory: ChatSummary[]
): ChatSummary[] => {
  if (!existingHistory || existingHistory.length === 0) {
    return serverHistory;
  }

  const placeholderMap = new Map(
    existingHistory.filter((chat) => chat.isPlaceholder).map((chat) => [chat.id, chat])
  );

  if (placeholderMap.size === 0) {
    return serverHistory;
  }

  const merged = serverHistory.map((chat) => {
    const placeholder = placeholderMap.get(chat.id);
    if (!placeholder) {
      return chat;
    }
    placeholderMap.delete(chat.id);
    return {
      ...placeholder,
      ...chat,
      title: placeholder.title || chat.title,
      createdAt: Math.min(chat.createdAt, placeholder.createdAt),
      updatedAt: Math.max(chat.updatedAt, placeholder.updatedAt),
      isPlaceholder: false,
    };
  });

  const remainingPlaceholders = Array.from(placeholderMap.values()).sort((a, b) => {
    const aTimestamp = a.updatedAt || a.createdAt || 0;
    const bTimestamp = b.updatedAt || b.createdAt || 0;
    return bTimestamp - aTimestamp;
  });
  return [...remainingPlaceholders, ...merged];
};

const resolveApiErrorMessage = (responseText: string, fallback: string): string => {
  if (!responseText) {
    return fallback;
  }

  try {
    const payload = JSON.parse(responseText) as
      | { error?: string; details?: string; message?: string }
      | null;
    return payload?.error || payload?.details || payload?.message || fallback;
  } catch {
    const trimmed = responseText.trim();
    return trimmed || fallback;
  }
};

export function useChatHistory(
  userId?: string,
  options?: {
    walletAddress?: string;
    signMessage?: (message: string) => Promise<string>;
  }
): UseChatHistoryReturn {
  const { walletAddress, signMessage } = options || {};
  const [chatHistory, setChatHistory] = useState<ChatSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [piiParametersByChatId, setPiiParametersByChatId] = useState<Record<string, Record<string, string>>>({});
  const [piiSegmentsByChatId, setPiiSegmentsByChatId] = useState<
    Record<string, Record<string, PiiSegment[]>>
  >({});
  const historyRequestRef = useRef<Promise<void> | null>(null);
  const lastFetchedUserRef = useRef<string | null>(null);
  const lastFetchedAtRef = useRef<number>(0);
  const activeUserRef = useRef<string | null>(userId || null);
  const lastResetUserRef = useRef<string | null>(userId || null);
  activeUserRef.current = userId || null;

  useEffect(() => {
    const nextUser = userId || null;
    if (lastResetUserRef.current === nextUser) {
      return;
    }

    console.log('🔄 [CHAT HISTORY] Active user changed, clearing in-memory chat cache');
    lastResetUserRef.current = nextUser;
    historyRequestRef.current = null;
    lastFetchedUserRef.current = null;
    lastFetchedAtRef.current = 0;
    setChatHistory([]);
    setPiiParametersByChatId({});
    setPiiSegmentsByChatId({});
    setError(null);
    setIsLoading(false);
  }, [userId]);

  const cacheChatPiiParameters = useCallback((chatId: string, params?: Record<string, string>) => {
    if (!chatId || !params || Object.keys(params).length === 0) {
      return;
    }
    setPiiParametersByChatId((prev) => ({
      ...prev,
      [chatId]: {
        ...(prev[chatId] || {}),
        ...params,
      },
    }));
  }, []);

  const getCachedChatPiiParameters = useCallback(
    (chatId: string) => {
      if (!chatId) {
        return undefined;
      }
      return piiParametersByChatId[chatId];
    },
    [piiParametersByChatId]
  );

  const cacheMessagePiiSegments = useCallback(
    (chatId: string, messageId: string, segments?: PiiSegment[]) => {
      if (!chatId || !messageId || !segments || segments.length === 0) {
        return;
      }
      setPiiSegmentsByChatId((prev) => ({
        ...prev,
        [chatId]: {
          ...(prev[chatId] || {}),
          [messageId]: segments,
        },
      }));
    },
    []
  );

  const getCachedMessagePiiSegments = useCallback(
    (chatId: string, messageId: string) => {
      if (!chatId || !messageId) {
        return undefined;
      }
      return piiSegmentsByChatId[chatId]?.[messageId];
    },
    [piiSegmentsByChatId]
  );

  const fetchChatHistory = useCallback(async (uid: string, options?: { force?: boolean }) => {
    if (!uid) return;
    if (activeUserRef.current !== uid) {
      console.log('⚠️ [CHAT HISTORY] Ignoring fetch for inactive user');
      return;
    }

    const force = options?.force === true;
    const now = Date.now();

    if (
      !force &&
      lastFetchedUserRef.current === uid &&
      now - lastFetchedAtRef.current < MIN_FETCH_INTERVAL_MS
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

    const resolvedWalletAddress = walletAddress?.trim();
    const canUseWalletAuth = Boolean(resolvedWalletAddress && signMessage);

    let authMessage: string | undefined;
    let signature: string | undefined;
    if (canUseWalletAuth) {
      try {
        authMessage = buildAuthMessage('chat_history_read');
        signature = await signMessage!(authMessage);
      } catch (err: any) {
        console.warn(
          '⚠️ [CHAT HISTORY] Failed to sign auth message, falling back to unsigned fetch:',
          err
        );
      }
    } else {
      console.log('ℹ️  [CHAT HISTORY] Wallet auth not ready, using unsigned history fetch');
    }

    const requestUrl = new URL(url);
    requestUrl.searchParams.set('userId', uid);
    if (resolvedWalletAddress && authMessage && signature) {
      attachWalletQueryAuth(requestUrl, resolvedWalletAddress, authMessage, signature);
    }
    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(resolvedWalletAddress && authMessage && signature
        ? (buildWalletAuthHeaders(
            resolvedWalletAddress,
            authMessage,
            signature
          ) as Record<string, string>)
        : {}),
    };

    console.log('🛰️ [CHAT HISTORY] Outgoing history request', {
      method: 'GET',
      requestUrl: requestUrl.toString(),
      headers: requestHeaders,
      auth:
        resolvedWalletAddress && authMessage && signature
          ? {
              walletAddress: resolvedWalletAddress,
              authMessage,
              signature,
            }
          : null,
    });

    const requestPromise = (async () => {
      const isActiveUser = () => activeUserRef.current === uid;
      if (!isActiveUser()) {
        return;
      }

      setIsLoading(true);
      setError(null);

      let lastError: Error | null = null;

      for (const delay of RETRY_DELAYS_MS) {
        if (delay) {
          await sleep(delay);
        }

        try {
          console.log('📜 [CHAT HISTORY] Fetching chat history');

          const res = await fetch(requestUrl.toString(), {
            method: 'GET',
            headers: requestHeaders,
          });

          const responseText = await res.text();

          if (!res.ok) {
            const transient = res.status === 429 || res.status >= 500;
            const errorMessage = `Failed to load chat history (${res.status})`;
            console.error('❌ [CHAT HISTORY] Server returned error:', { status: res.status });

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
          if (!isActiveUser()) {
            return;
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
            const pinnedSource = pickTimestampValue(chat, ['pinnedAt', 'pinned_at']);

            const createdAt = normalizeTimestamp(createdSource);
            const updatedAt = normalizeTimestamp(updatedSource ?? createdSource);
            const isPinned = Boolean(chat?.isPinned ?? chat?.is_pinned);
            const normalizedPinnedAt = normalizeTimestamp(pinnedSource);

            return {
              id: String(chat.id),
              title: typeof chat.title === 'string' ? chat.title : '',
              createdAt,
              updatedAt,
              isPinned,
              pinnedAt: isPinned && normalizedPinnedAt > 0 ? normalizedPinnedAt : null,
            };
          });

          lastFetchedUserRef.current = uid;
          lastFetchedAtRef.current = Date.now();
          setChatHistory((prev) => mergeServerHistoryWithOptimistic(normalizedHistory, prev));
          setError(null);
          return;
        } catch (err: any) {
          lastError = err instanceof Error ? err : new Error('Failed to load chat history');
        }
      }

      if (isActiveUser()) {
        setChatHistory([]);
        if (lastError) {
          setError(lastError.message);
          throw lastError;
        } else {
          setError('Failed to load chat history');
          throw new Error('Failed to load chat history');
        }
      }
    })().finally(() => {
      historyRequestRef.current = null;
      if (activeUserRef.current === uid) {
        setIsLoading(false);
      }
    });

    historyRequestRef.current = requestPromise;
    return requestPromise;
  }, [signMessage, walletAddress]);

  const fetchChat = useCallback(
    async (uid: string, chatId: string): Promise<ChatPayload | null> => {
      if (activeUserRef.current !== uid) {
        console.log('⚠️ [CHAT HISTORY] Ignoring chat fetch for inactive user');
        return null;
      }
      try {
        const isActiveUser = () => activeUserRef.current === uid;
        const url = buildTeeEnclaveUrl('/chat');
        if (!url) {
          throw new Error('TEE enclave URL not configured');
        }

        const resolvedWalletAddress = walletAddress?.trim();
        const canUseWalletAuth = Boolean(resolvedWalletAddress && signMessage);

        let authMessage: string | undefined;
        let signature: string | undefined;
        if (canUseWalletAuth) {
          try {
            authMessage = buildAuthMessage('chat_read');
            signature = await signMessage!(authMessage);
          } catch {
            console.warn(
              '⚠️ [CHAT HISTORY] Failed to sign chat fetch auth, falling back to unsigned request'
            );
          }
        } else {
          console.log('ℹ️  [CHAT HISTORY] Wallet auth not ready, using unsigned chat fetch');
        }

        const requestUrl = new URL(url);
        requestUrl.searchParams.set('userId', uid);
        requestUrl.searchParams.set('chatId', chatId);
        if (resolvedWalletAddress && authMessage && signature) {
          attachWalletQueryAuth(requestUrl, resolvedWalletAddress, authMessage, signature);
        }

        console.log('💬 [CHAT HISTORY] Fetching individual chat');
        void diagLog('chat.fetch_chat.start', { chatId, hasUserId: Boolean(uid) });

        const res = await fetch(requestUrl.toString(), {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(resolvedWalletAddress && authMessage && signature
              ? (buildWalletAuthHeaders(
                  resolvedWalletAddress,
                  authMessage,
                  signature
                ) as Record<string, string>)
              : {}),
          },
        });

        const responseText = await res.text();
        void diagLog('chat.fetch_chat.response', {
          chatId,
          status: res.status,
          ok: res.ok,
          bytes: responseText.length,
        });

        if (!res.ok) {
          const transient = res.status === 429 || res.status >= 500;
          console.error('❌ [CHAT HISTORY] Server returned error:', { status: res.status });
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
        console.log(
          '✅ [CHAT HISTORY] Successfully loaded chat with',
          data.messages?.length || 0,
          'messages'
        );
        if (!isActiveUser()) {
          return null;
        }
        void diagLog('chat.fetch_chat.parsed', { chatId, messageCount: data.messages?.length || 0 });
        if (chatId && data?.piiParameters) {
          setPiiParametersByChatId((prev) => ({
            ...prev,
            [chatId]: {
              ...(prev[chatId] || {}),
              ...data.piiParameters,
            },
          }));
        }
        return data as ChatPayload;
      } catch (err: any) {
        console.error('❌ [CHAT HISTORY] Error fetching chat:', err);
        void diagLog('chat.fetch_chat.error', {
          chatId,
          errorMessage: err?.message,
          errorName: err?.name,
        });
        if (activeUserRef.current === uid) {
          setError(err.message || 'Failed to load chat');
        }
        return null;
      }
    },
    [signMessage, walletAddress]
  );

  const setChatPinned = useCallback(
    async (uid: string, chatId: string, pinned: boolean): Promise<PinResult> => {
      if (!uid) {
        throw new Error('Missing user ID');
      }
      if (!chatId) {
        throw new Error('Missing chat ID');
      }

      const path = pinned ? '/chat-history/pin' : '/chat-history/unpin';
      const url = buildTeeEnclaveUrl(path);
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const resolvedWalletAddress = walletAddress?.trim();
      const canUseWalletAuth = Boolean(resolvedWalletAddress && signMessage);
      let authMessage: string | undefined;
      let signature: string | undefined;

      if (canUseWalletAuth) {
        try {
          authMessage = buildAuthMessage('chat_history_write');
          signature = await signMessage!(authMessage);
        } catch {
          console.warn(
            '⚠️ [CHAT HISTORY] Failed to sign pin update auth, falling back to unsigned request'
          );
        }
      } else {
        console.log('ℹ️  [CHAT HISTORY] Wallet auth not ready, using unsigned pin update');
      }

      const requestBody: Record<string, string> = {
        userId: uid,
        chatId,
      };
      if (resolvedWalletAddress && authMessage && signature) {
        requestBody.walletAddress = resolvedWalletAddress;
        requestBody.authMessage = authMessage;
        requestBody.signature = signature;
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(resolvedWalletAddress && authMessage && signature
            ? (buildWalletAuthHeaders(
                resolvedWalletAddress,
                authMessage,
                signature
              ) as Record<string, string>)
            : {}),
        },
        body: JSON.stringify(requestBody),
      });

      const responseText = await res.text();
      let data: any = {};
      if (responseText) {
        try {
          data = JSON.parse(responseText);
        } catch {
          data = {};
        }
      }

      if (!res.ok) {
        const error: Error & { code?: string; maxPinnedChats?: number } = new Error(
          data?.error || `Failed to ${pinned ? 'pin' : 'unpin'} chat`
        );
        if (typeof data?.code === 'string') {
          error.code = data.code;
        }
        if (typeof data?.maxPinnedChats === 'number') {
          error.maxPinnedChats = data.maxPinnedChats;
        }
        throw error;
      }

      const normalizedPinnedAt = normalizeTimestamp(data?.pinnedAt);
      const result: PinResult = {
        chatId: String(data?.chatId ?? chatId),
        isPinned: Boolean(data?.isPinned),
        pinnedAt: normalizedPinnedAt > 0 ? normalizedPinnedAt : null,
        pinnedCount: typeof data?.pinnedCount === 'number' ? data.pinnedCount : 0,
        maxPinnedChats: typeof data?.maxPinnedChats === 'number' ? data.maxPinnedChats : 5,
      };

      setChatHistory((prev) =>
        sortChatHistory(
          prev.map((chat) => {
            if (chat.id !== chatId) {
              return chat;
            }
            return {
              ...chat,
              isPinned: result.isPinned,
              pinnedAt: result.pinnedAt,
            };
          })
        )
      );

      lastFetchedAtRef.current = 0;
      if (activeUserRef.current === uid) {
        void fetchChatHistory(uid, { force: true }).catch((err) => {
          console.warn('⚠️ [CHAT HISTORY] Failed to refresh after pin update:', err);
        });
      }

      return result;
    },
    [fetchChatHistory, signMessage, walletAddress]
  );

  const deleteChat = useCallback(
    async (uid: string, chatId: string): Promise<void> => {
      if (!uid) {
        throw new Error('Missing user ID');
      }
      if (!chatId) {
        throw new Error('Missing chat ID');
      }

      const url = buildTeeEnclaveUrl('/chat');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const resolvedWalletAddress = walletAddress?.trim();
      if (!resolvedWalletAddress) {
        throw new Error('Wallet address not available');
      }
      if (!signMessage) {
        throw new Error('Wallet signing not available');
      }

      const authMessage = buildAuthMessage('chat_delete');
      const signature = await signMessage(authMessage);

      const res = await fetch(url, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(buildWalletAuthHeaders(
            resolvedWalletAddress,
            authMessage,
            signature
          ) as Record<string, string>),
        },
        body: JSON.stringify({
          userId: uid,
          chatId,
          walletAddress: resolvedWalletAddress,
          authMessage,
          signature,
        }),
      });

      const responseText = await res.text();
      if (!res.ok) {
        throw new Error(
          resolveApiErrorMessage(responseText, `Failed to delete chat (${res.status})`)
        );
      }

      setChatHistory((prev) => sortChatHistory(prev.filter((chat) => chat.id !== chatId)));
      setPiiParametersByChatId((prev) => {
        if (!(chatId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
      setPiiSegmentsByChatId((prev) => {
        if (!(chatId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
      lastFetchedAtRef.current = 0;
      setError(null);
    },
    [signMessage, walletAddress]
  );

  const deleteAllChats = useCallback(
    async (uid: string): Promise<void> => {
      if (!uid) {
        throw new Error('Missing user ID');
      }

      const url = buildTeeEnclaveUrl('/chats');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const resolvedWalletAddress = walletAddress?.trim();
      if (!resolvedWalletAddress) {
        throw new Error('Wallet address not available');
      }
      if (!signMessage) {
        throw new Error('Wallet signing not available');
      }

      const authMessage = buildAuthMessage('chat_history_delete');
      const signature = await signMessage(authMessage);

      const res = await fetch(url, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(buildWalletAuthHeaders(
            resolvedWalletAddress,
            authMessage,
            signature
          ) as Record<string, string>),
        },
        body: JSON.stringify({
          userId: uid,
          walletAddress: resolvedWalletAddress,
          authMessage,
          signature,
        }),
      });

      const responseText = await res.text();
      if (!res.ok) {
        throw new Error(
          resolveApiErrorMessage(responseText, `Failed to delete all chats (${res.status})`)
        );
      }

      setChatHistory([]);
      setPiiParametersByChatId({});
      setPiiSegmentsByChatId({});
      lastFetchedAtRef.current = 0;
      setError(null);
    },
    [signMessage, walletAddress]
  );

  const refreshHistory = useCallback(async () => {
    if (userId) {
      await fetchChatHistory(userId, { force: true });
    }
  }, [userId, fetchChatHistory]);

  const upsertLocalChat = useCallback(
    (chat: Partial<ChatSummary> & { id: string }) => {
      setChatHistory((prev) => {
        const existingIndex = prev.findIndex((item) => item.id === chat.id);
        const next = [...prev];

        const safeChat: ChatSummary = {
          id: chat.id,
          title: chat.title ?? (existingIndex >= 0 ? prev[existingIndex].title : ''),
          createdAt: chat.createdAt ?? (existingIndex >= 0 ? prev[existingIndex].createdAt : Date.now()),
          updatedAt:
            chat.updatedAt ??
            chat.createdAt ??
            (existingIndex >= 0 ? prev[existingIndex].updatedAt : Date.now()),
          isPinned: chat.isPinned ?? (existingIndex >= 0 ? prev[existingIndex].isPinned : false),
          pinnedAt:
            chat.pinnedAt === undefined
              ? existingIndex >= 0
                ? prev[existingIndex].pinnedAt ?? null
                : null
              : chat.pinnedAt,
          isPlaceholder: chat.isPlaceholder ?? (existingIndex >= 0 ? prev[existingIndex].isPlaceholder : false),
        };

        if (existingIndex >= 0) {
          const existing = prev[existingIndex];
          const merged: ChatSummary = {
            ...existing,
            ...safeChat,
            title: safeChat.title ?? existing.title,
            createdAt: safeChat.createdAt ?? existing.createdAt,
            updatedAt: safeChat.updatedAt ?? existing.updatedAt,
            isPinned:
              typeof safeChat.isPinned === 'boolean' ? safeChat.isPinned : existing.isPinned,
            pinnedAt:
              safeChat.pinnedAt === undefined ? existing.pinnedAt ?? null : safeChat.pinnedAt ?? null,
            isPlaceholder:
              typeof safeChat.isPlaceholder === 'boolean' ? safeChat.isPlaceholder : existing.isPlaceholder,
          };

          if (
            merged.title === existing.title &&
            merged.createdAt === existing.createdAt &&
            merged.updatedAt === existing.updatedAt &&
            merged.isPinned === existing.isPinned &&
            merged.pinnedAt === existing.pinnedAt &&
            merged.isPlaceholder === existing.isPlaceholder
          ) {
            return prev;
          }

          next[existingIndex] = merged;
        } else {
          next.push(safeChat);
        }

        return sortChatHistory(next);
      });
    },
    []
  );

  const updateLocalChatTitle = useCallback(
    (chatId: string, title: string) => {
      if (!title) {
        return;
      }

      setChatHistory((prev) => {
        const index = prev.findIndex((chat) => chat.id === chatId);
        if (index === -1) {
          return prev;
        }

        if (prev[index].title === title) {
          return prev;
        }

        const next = [...prev];
        next[index] = {
          ...prev[index],
          title,
        };
        return sortChatHistory(next);
      });
    },
    []
  );

  return {
    chatHistory,
    isLoading,
    error,
    fetchChatHistory,
    fetchChat,
    setChatPinned,
    deleteChat,
    deleteAllChats,
    refreshHistory,
    upsertLocalChat,
    updateLocalChatTitle,
    cacheChatPiiParameters,
    cacheMessagePiiSegments,
    getCachedChatPiiParameters,
    getCachedMessagePiiSegments,
  };
}
