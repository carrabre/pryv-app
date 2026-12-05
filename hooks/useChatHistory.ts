/**
 * Encrypted Chat History Hook
 * Uses encrypted chat v2 storage as the canonical client path and migrates legacy chats when needed.
 */

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { buildTeeEnclaveUrl } from '@/constants/api';
import {
  attachWalletQueryAuth,
  buildAuthMessage,
  buildWalletAuthHeaders,
} from '@/utils/api';
import type { PiiSegment } from '@/utils/piiSegments';
import { useAccount } from '@/providers/AccountProvider';
import { createOfflineBackup } from '@/lib/chat/recoveryBackup';
import { resolveMobileChatReadAuthState } from '@/lib/chat/authReadiness';
import {
  buildEncryptedChatSnapshotMessages,
  computeNextRevision,
  createHistoryTitleFromMessages,
  decryptChatDocument,
  isChatDocumentVersionV2,
  decryptChatHistoryDocument,
  encryptChatDocument,
  encryptChatHistoryDocument,
  getUserWrapKey,
  mergeChatPiiParameters,
  type EncryptedChatSnapshotMessage,
  type EncryptedChatDocumentV2,
  type EncryptedChatHistoryDocumentV2,
  type PlainChatDocumentV2,
  type PlainChatHistoryDocumentV2,
} from '@/lib/chat/encryptedV2';

const MAX_PINNED_CHATS = 5;
const DEFAULT_CHAT_HISTORY_TITLE = 'New Chat';

export interface ChatSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  parentChatId?: string | null;
  branchedFromMessageId?: string | null;
  isPinned?: boolean;
  pinnedAt?: number | null;
  isPlaceholder?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  createdAt: number;
  summary?: string;
  metadata?: Record<string, any>;
}

export interface ChatPayload {
  messages: ChatMessage[];
  piiParameters: Record<string, string>;
  title?: string;
  createdAt?: number;
  updatedAt?: number;
  parentChatId?: string | null;
  branchedFromMessageId?: string | null;
}

export interface EncryptedChatExportPayload {
  version: number;
  encrypted: boolean;
  format: string;
  exportedAt?: number;
  exported_at?: number;
  userId?: string;
  history?: unknown;
  chats: unknown[];
  missingChatIds?: string[];
  missing_chat_ids?: string[];
}

export interface SaveEncryptedChatSnapshotInput {
  userId: string;
  chatId: string;
  messages?: ChatMessage[];
  baseMessages?: ChatMessage[];
  submittedUserMessage?: ChatMessage;
  completedAssistantMessage?: ChatMessage;
  title?: string;
  parentChatId?: string | null;
  branchedFromMessageId?: string | null;
}

export interface UseChatHistoryReturn {
  chatHistory: ChatSummary[];
  isLoading: boolean;
  error: string | null;
  encryptedChatV2Enabled: boolean;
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
  createRecoveryBackup: (userId: string) => Promise<ReturnType<typeof createOfflineBackup>>;
  exportEncryptedChatArchive: (userId: string, chatId?: string) => Promise<EncryptedChatExportPayload>;
  saveEncryptedChatSnapshot: (input: SaveEncryptedChatSnapshotInput) => Promise<void>;
}

const RETRY_DELAYS_MS = [0, 600, 1800];
const MIN_FETCH_INTERVAL_MS = 4000;
const ENCRYPTED_KEY_SIGNATURE_TIMEOUT_MS = 45_000;
const AUTH_SIGNATURE_TIMEOUT_MS = 45_000;
const ENCRYPTED_SAVE_VERIFY_DELAYS_MS = [0, 500, 1500, 3000, 6000];
const encryptedMigrationPromisesByUser = new Map<string, Promise<boolean>>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(message));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
};

const shortId = (value?: string | null): string | undefined => {
  if (!value) {
    return undefined;
  }
  return value.length > 12 ? `${value.slice(0, 8)}...${value.slice(-4)}` : value;
};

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

const normalizeLegacyChatDocument = (raw: any, chatId: string): PlainChatDocumentV2 => {
  const createdAt = normalizeTimestamp(raw?.createdAt ?? raw?.created_at) || Date.now();
  const updatedAt =
    normalizeTimestamp(raw?.updatedAt ?? raw?.updated_at ?? createdAt) || createdAt;

  const messages = Array.isArray(raw?.messages)
    ? raw.messages
        .map((message: any) => {
          if (!message || typeof message !== 'object') return null;
          const id = String(message.id ?? '');
          const role = String(message.role ?? '');
          if (!id || !role) return null;
          return {
            id,
            role,
            createdAt:
              normalizeTimestamp(message.createdAt ?? message.created_at) || createdAt,
            content: String(message.content ?? ''),
            ...(typeof message.summary === 'string' && message.summary.trim().length > 0
              ? { summary: message.summary }
              : {}),
          };
        })
        .filter(
          (
            message: PlainChatDocumentV2['messages'][number] | null
          ): message is PlainChatDocumentV2['messages'][number] => message != null
        )
    : [];

  return {
    chatId,
    revision: 1,
    createdAt,
    updatedAt,
    parentChatId:
      typeof (raw?.parentChatId ?? raw?.parent_chat_id) === 'string'
        ? String(raw.parentChatId ?? raw.parent_chat_id)
        : null,
    branchedFromMessageId:
      typeof (raw?.branchedFromMessageId ?? raw?.branched_from_message_id) === 'string'
        ? String(raw.branchedFromMessageId ?? raw.branched_from_message_id)
        : null,
    messages,
    piiParameters:
      raw?.piiParameters && typeof raw.piiParameters === 'object' && !Array.isArray(raw.piiParameters)
        ? (raw.piiParameters as Record<string, string>)
        : {},
  };
};

export function useChatHistory(
  userId?: string,
  options?: {
    walletAddress?: string;
    signMessage?: (message: string) => Promise<string>;
  }
): UseChatHistoryReturn {
  const { walletAddress, signMessage } = options || {};
  const {
    user,
    refreshUser,
    isEncryptedChatWalletSupported,
    hasResolvedAuth,
    isAuthenticated,
    isWalletAutoConnecting,
    canSignAuthenticatedRequests,
  } = useAccount();
  const [chatHistory, setChatHistory] = useState<ChatSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forceEncryptedMode, setForceEncryptedMode] = useState(false);
  const [piiParametersByChatId, setPiiParametersByChatId] = useState<Record<string, Record<string, string>>>({});
  const [piiSegmentsByChatId, setPiiSegmentsByChatId] = useState<
    Record<string, Record<string, PiiSegment[]>>
  >({});
  const historyRequestRef = useRef<Promise<void> | null>(null);
  const lastFetchedUserRef = useRef<string | null>(null);
  const lastFetchedAtRef = useRef<number>(0);
  const activeUserRef = useRef<string | null>(userId || null);
  const lastResetContextRef = useRef<{
    userId: string | null;
    encryptedChatV2Enabled: boolean;
  }>({
    userId: userId || null,
    encryptedChatV2Enabled: Boolean(user?.encryptedChatV2Enabled),
  });
  const serverEncryptedChatV2Enabled = Boolean(user?.encryptedChatV2Enabled);
  const canUseEncryptedChatV2 =
    Boolean(userId) &&
    Boolean(walletAddress?.trim()) &&
    Boolean(signMessage) &&
    Boolean(isEncryptedChatWalletSupported) &&
    Boolean(canSignAuthenticatedRequests);
  const encryptedChatV2Enabled =
    forceEncryptedMode || serverEncryptedChatV2Enabled || canUseEncryptedChatV2;
  const readAuthDecision = useMemo(
    () =>
      resolveMobileChatReadAuthState({
        encryptedChatV2Enabled,
        walletAddress,
        hasSigner: Boolean(signMessage),
        hasResolvedAuth,
        isAuthenticated,
        isWalletAutoConnecting,
        canSignAuthenticatedRequests,
      }),
    [
      canSignAuthenticatedRequests,
      encryptedChatV2Enabled,
      hasResolvedAuth,
      isAuthenticated,
      isWalletAutoConnecting,
      signMessage,
      walletAddress,
    ]
  );
  const ensureEncryptedChatWalletSupported = useCallback(() => {
    if (!encryptedChatV2Enabled) {
      return;
    }
    if (!isEncryptedChatWalletSupported) {
      throw new Error('Encrypted chat currently requires your Pryv thirdweb in-app wallet.');
    }
  }, [encryptedChatV2Enabled, isEncryptedChatWalletSupported]);
  activeUserRef.current = userId || null;

  useEffect(() => {
    const nextContext = {
      userId: userId || null,
      encryptedChatV2Enabled,
    };
    if (
      lastResetContextRef.current.userId === nextContext.userId &&
      lastResetContextRef.current.encryptedChatV2Enabled === nextContext.encryptedChatV2Enabled
    ) {
      return;
    }
    lastResetContextRef.current = nextContext;
    historyRequestRef.current = null;
    lastFetchedUserRef.current = null;
    lastFetchedAtRef.current = 0;
    setChatHistory([]);
    setPiiParametersByChatId({});
    setPiiSegmentsByChatId({});
    setForceEncryptedMode(serverEncryptedChatV2Enabled || canUseEncryptedChatV2);
    setError(null);
    setIsLoading(false);
  }, [
    canUseEncryptedChatV2,
    encryptedChatV2Enabled,
    serverEncryptedChatV2Enabled,
    userId,
  ]);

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

  const buildSignedHeaders = useCallback(
    async (action: string) => {
      const resolvedWalletAddress = walletAddress?.trim();
      if (!resolvedWalletAddress || !signMessage) {
        throw new Error('Wallet signing is not available');
      }
      const authMessage = buildAuthMessage(action);
      const signature = await withTimeout(
        signMessage(authMessage),
        AUTH_SIGNATURE_TIMEOUT_MS,
        'Approve the wallet signature prompt to continue secured chat sync.'
      );
      return {
        walletAddress: resolvedWalletAddress,
        authMessage,
        signature,
        headers: {
          'Content-Type': 'application/json',
          ...(buildWalletAuthHeaders(
            resolvedWalletAddress,
            authMessage,
            signature
          ) as Record<string, string>),
        },
      };
    },
    [signMessage, walletAddress]
  );

  const buildSignedQueryUrl = useCallback(
    async (path: string, query: Record<string, string>, action: string) => {
      const url = buildTeeEnclaveUrl(path);
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const signed = await buildSignedHeaders(action);
      const requestUrl = new URL(url);
      Object.entries(query).forEach(([key, value]) => {
        requestUrl.searchParams.set(key, value);
      });
      attachWalletQueryAuth(
        requestUrl,
        signed.walletAddress,
        signed.authMessage,
        signed.signature
      );
      return {
        url: requestUrl.toString(),
        headers: signed.headers,
      };
    },
    [buildSignedHeaders]
  );

  const getWrapKey = useCallback(async (resolvedUserId: string) => {
    ensureEncryptedChatWalletSupported();
    const resolvedWalletAddress = walletAddress?.trim();
    if (!resolvedWalletAddress || !signMessage) {
      throw new Error('Wallet signing is not available');
    }
    console.info('[ChatHistory] encrypted wrap key requested', {
      userId: shortId(resolvedUserId),
      walletAddress: shortId(resolvedWalletAddress),
    });
    try {
      const wrapKey = await getUserWrapKey({
        walletAddress: resolvedWalletAddress,
        userHash: resolvedUserId,
        signMessage: async (message: string) => {
          console.info('[ChatHistory] encrypted key signature requested', {
            userId: shortId(resolvedUserId),
            walletAddress: shortId(resolvedWalletAddress),
          });
          const signature = await withTimeout(
            signMessage(message),
            ENCRYPTED_KEY_SIGNATURE_TIMEOUT_MS,
            'Approve the encrypted chat key signature prompt to sync encrypted chats.'
          );
          console.info('[ChatHistory] encrypted key signature completed', {
            userId: shortId(resolvedUserId),
            walletAddress: shortId(resolvedWalletAddress),
          });
          return signature;
        },
      });
      console.info('[ChatHistory] encrypted wrap key ready', {
        userId: shortId(resolvedUserId),
        walletAddress: shortId(resolvedWalletAddress),
      });
      return wrapKey;
    } catch (err: any) {
      console.warn('[ChatHistory] encrypted wrap key failed', {
        userId: shortId(resolvedUserId),
        walletAddress: shortId(resolvedWalletAddress),
        message: err instanceof Error ? err.message : 'Unknown encrypted key signature error',
      });
      throw err;
    }
  }, [ensureEncryptedChatWalletSupported, signMessage, walletAddress]);

  const fetchEncryptedHistoryDocument = useCallback(
    async (resolvedUserId: string): Promise<EncryptedChatHistoryDocumentV2 | null> => {
      const { url, headers } = await buildSignedQueryUrl(
        '/v2/chat-history',
        { userId: resolvedUserId },
        'chat_history_read'
      );
      const res = await fetch(url, {
        method: 'GET',
        headers,
      });
      if (res.status === 404) {
        console.info('[ChatHistory] encrypted history not found', {
          userId: shortId(resolvedUserId),
          status: res.status,
        });
        return null;
      }
      const responseText = await res.text();
      if (!res.ok) {
        console.warn('[ChatHistory] encrypted history read failed', {
          userId: shortId(resolvedUserId),
          status: res.status,
          message: resolveApiErrorMessage(responseText, `Failed to load encrypted chat history (${res.status})`),
        });
        throw new Error(resolveApiErrorMessage(responseText, `Failed to load encrypted chat history (${res.status})`));
      }
      const payload = JSON.parse(responseText) as { document?: EncryptedChatHistoryDocumentV2 };
      console.info('[ChatHistory] encrypted history loaded', {
        userId: shortId(resolvedUserId),
        hasDocument: Boolean(payload.document),
      });
      if (!payload.document || !isChatDocumentVersionV2(payload.document.version) || !Array.isArray(payload.document.items)) {
        throw new Error('Invalid encrypted history response.');
      }
      return payload.document;
    },
    [buildSignedQueryUrl]
  );

  const fetchEncryptedChatDocument = useCallback(
    async (resolvedUserId: string, chatId: string): Promise<EncryptedChatDocumentV2 | null> => {
      const { url, headers } = await buildSignedQueryUrl(
        '/v2/chat',
        { userId: resolvedUserId, chatId },
        'chat_read'
      );
      const res = await fetch(url, {
        method: 'GET',
        headers,
      });
      if (res.status === 404) {
        return null;
      }
      const responseText = await res.text();
      if (!res.ok) {
        throw new Error(resolveApiErrorMessage(responseText, `Failed to load encrypted chat (${res.status})`));
      }
      const payload = JSON.parse(responseText) as { document?: EncryptedChatDocumentV2 };
      if (!payload.document || !isChatDocumentVersionV2(payload.document.version) || payload.document.chatId !== chatId || !Array.isArray(payload.document.messages)) {
        throw new Error('Invalid encrypted chat response.');
      }
      return payload.document;
    },
    [buildSignedQueryUrl]
  );

  const putEncryptedChatDocument = useCallback(
    async (resolvedUserId: string, chatId: string, document: EncryptedChatDocumentV2) => {
      const url = buildTeeEnclaveUrl('/v2/chat');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const signed = await buildSignedHeaders('chat_write');
      const res = await fetch(url, {
        method: 'PUT',
        headers: signed.headers,
        body: JSON.stringify({
          userId: resolvedUserId,
          chatId,
          document,
          walletAddress: signed.walletAddress,
          authMessage: signed.authMessage,
          signature: signed.signature,
        }),
      });
      const responseText = await res.text();
      if (!res.ok) {
        throw new Error(resolveApiErrorMessage(responseText, `Failed to save encrypted chat (${res.status})`));
      }
    },
    [buildSignedHeaders]
  );

  const putEncryptedHistoryDocument = useCallback(
    async (resolvedUserId: string, document: EncryptedChatHistoryDocumentV2) => {
      const url = buildTeeEnclaveUrl('/v2/chat-history');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const signed = await buildSignedHeaders('chat_history_write');
      const res = await fetch(url, {
        method: 'PUT',
        headers: signed.headers,
        body: JSON.stringify({
          userId: resolvedUserId,
          document,
          walletAddress: signed.walletAddress,
          authMessage: signed.authMessage,
          signature: signed.signature,
        }),
      });
      const responseText = await res.text();
      if (!res.ok) {
        throw new Error(resolveApiErrorMessage(responseText, `Failed to save encrypted chat history (${res.status})`));
      }
    },
    [buildSignedHeaders]
  );

  const activateEncryptedMode = useCallback(
    async (resolvedUserId: string) => {
      const url = buildTeeEnclaveUrl('/v2/chat-mode/activate');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const signed = await buildSignedHeaders('chat_history_write');
      const res = await fetch(url, {
        method: 'POST',
        headers: signed.headers,
        body: JSON.stringify({
          userId: resolvedUserId,
          walletAddress: signed.walletAddress,
          authMessage: signed.authMessage,
          signature: signed.signature,
        }),
      });
      const responseText = await res.text();
      if (!res.ok) {
        throw new Error(resolveApiErrorMessage(responseText, `Failed to activate encrypted chat mode (${res.status})`));
      }
      setForceEncryptedMode(true);
      await refreshUser();
    },
    [buildSignedHeaders, refreshUser]
  );

  const fetchLegacyChatHistoryOnly = useCallback(
    async (resolvedUserId: string): Promise<ChatSummary[]> => {
      const { url, headers } = await buildSignedQueryUrl(
        '/chat-history',
        { userId: resolvedUserId, legacyMigration: '1' },
        'chat_history_read'
      );
      const res = await fetch(url, {
        method: 'GET',
        headers,
      });
      const responseText = await res.text();
      if (!res.ok) {
        const errorMessage = `Failed to load legacy chat history (${res.status})`;
        console.warn('[ChatHistory] legacy history read failed', {
          userId: shortId(resolvedUserId),
          status: res.status,
          message: resolveApiErrorMessage(responseText, errorMessage),
        });
        throw new Error(errorMessage);
      }
      const data = JSON.parse(responseText) as any[];
      if (!Array.isArray(data) || data.some((item) => typeof item?.id !== 'string' || !item.id) ||
          new Set(data.map((item) => item.id)).size !== data.length) {
        throw new Error('Invalid legacy history inventory.');
      }
      const normalized = data.map((chat: any) => {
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
          parentChatId:
            typeof (chat.parentChatId ?? chat.parent_chat_id) === 'string'
              ? String(chat.parentChatId ?? chat.parent_chat_id)
              : null,
          branchedFromMessageId:
            typeof (chat.branchedFromMessageId ?? chat.branched_from_message_id) === 'string'
              ? String(chat.branchedFromMessageId ?? chat.branched_from_message_id)
              : null,
          isPinned,
          pinnedAt: isPinned && normalizedPinnedAt > 0 ? normalizedPinnedAt : null,
        } satisfies ChatSummary;
      });
      console.info('[ChatHistory] legacy history loaded', {
        userId: shortId(resolvedUserId),
        count: normalized.length,
      });
      return normalized;
    },
    [buildSignedQueryUrl]
  );

  const fetchLegacyChatOnly = useCallback(
    async (resolvedUserId: string, chatId: string): Promise<ChatPayload | null> => {
      const { url, headers } = await buildSignedQueryUrl(
        '/chat',
        { userId: resolvedUserId, chatId, legacyMigration: '1' },
        'chat_read'
      );
      const res = await fetch(url, {
        method: 'GET',
        headers,
      });
      const responseText = await res.text();
      if (!res.ok) {
        return null;
      }
      const raw = JSON.parse(responseText) as any;
      if (!Array.isArray(raw?.messages) || raw.messages.some((message: any) =>
        typeof message?.id !== 'string' || !message.id || typeof message.role !== 'string' || !message.role ||
        typeof message.content !== 'string'
      ) || new Set(raw.messages.map((message: { id: string }) => message.id)).size !== raw.messages.length) throw new Error('Invalid legacy chat. Migration paused.');
      return {
        messages: Array.isArray(raw?.messages)
          ? raw.messages.map((message: any) => ({
              ...message,
              createdAt: normalizeTimestamp(message?.createdAt ?? message?.created_at),
            }))
          : [],
        piiParameters:
          raw?.piiParameters && typeof raw.piiParameters === 'object' && !Array.isArray(raw.piiParameters)
            ? raw.piiParameters
            : {},
        title: typeof raw?.title === 'string' ? raw.title : undefined,
        createdAt: normalizeTimestamp(raw?.createdAt ?? raw?.created_at),
        updatedAt: normalizeTimestamp(raw?.updatedAt ?? raw?.updated_at),
        parentChatId:
          typeof (raw?.parentChatId ?? raw?.parent_chat_id) === 'string'
            ? String(raw.parentChatId ?? raw.parent_chat_id)
            : null,
        branchedFromMessageId:
          typeof (raw?.branchedFromMessageId ?? raw?.branched_from_message_id) === 'string'
            ? String(raw.branchedFromMessageId ?? raw.branched_from_message_id)
            : null,
      };
    },
    [buildSignedQueryUrl]
  );

  const migrateLegacyChatsIfNeeded = useCallback(
    async (resolvedUserId: string): Promise<boolean> => {
      const existingPromise = encryptedMigrationPromisesByUser.get(resolvedUserId);
      if (existingPromise) {
        console.info('[ChatHistory] migration already running; waiting for existing migration', {
          userId: shortId(resolvedUserId),
        });
        return existingPromise;
      }

      const basePromise = (async () => {
        const existingEncrypted = await fetchEncryptedHistoryDocument(resolvedUserId);
        if (existingEncrypted && serverEncryptedChatV2Enabled) return true;
        const legacyHistory = await fetchLegacyChatHistoryOnly(resolvedUserId);
        if (existingEncrypted) {
          const wrapKey = await getWrapKey(resolvedUserId);
          const verified = decryptChatHistoryDocument(existingEncrypted, wrapKey);
          const ids = new Set(verified.items.map((item) => item.id));
          if (ids.size !== verified.items.length || legacyHistory.some((item) => !ids.has(item.id))) {
            throw new Error('Encrypted history is incomplete. Migration paused.');
          }
          for (const chatId of ids) {
            const chat = await fetchEncryptedChatDocument(resolvedUserId, chatId);
            if (!chat || chat.chatId !== chatId) throw new Error('Encrypted chat is missing.');
            const copy = decryptChatDocument(chat, wrapKey);
            if (legacyHistory.some((item) => item.id === chatId)) {
              const raw = await fetchLegacyChatOnly(resolvedUserId, chatId);
              if (!raw) throw new Error('Cannot verify legacy chat.');
              const original = normalizeLegacyChatDocument(raw, chatId);
              const messages = new Map(copy.messages.map((message) => [message.id, message]));
              const missing = original.messages.some((message) => {
                const saved = messages.get(message.id);
                return !saved || message.content !== saved.content || message.role !== saved.role ||
                  message.summary !== saved.summary;
              });
              if (missing || Object.entries(original.piiParameters).some(([k, v]) => copy.piiParameters[k] !== v)) {
                throw new Error('Encrypted copy differs from legacy chat. Migration paused.');
              }
            }
          }
          await activateEncryptedMode(resolvedUserId);
          return true;
        }
        if (!legacyHistory.length) {
          console.info('[ChatHistory] migration skipped; no legacy history', {
            userId: shortId(resolvedUserId),
          });
          setForceEncryptedMode(true);
          if (!serverEncryptedChatV2Enabled) {
            await activateEncryptedMode(resolvedUserId);
          }
          return true;
        }
        console.info('[ChatHistory] migrating legacy history to encrypted storage', {
          userId: shortId(resolvedUserId),
          count: legacyHistory.length,
        });

        const wrapKey = await getWrapKey(resolvedUserId);
        const encryptedHistoryItems: PlainChatHistoryDocumentV2['items'] = [];

        for (const [index, legacySummary] of legacyHistory.entries()) {
          try {
            console.info('[ChatHistory] loading legacy chat for encrypted migration', {
              userId: shortId(resolvedUserId),
              chatId: shortId(legacySummary.id),
              index: index + 1,
              total: legacyHistory.length,
            });
            const legacyChat = await fetchLegacyChatOnly(resolvedUserId, legacySummary.id);
            if (!legacyChat) {
              throw new Error('A chat listed in history could not be read. Migration paused.');
            }
            const normalizedLegacyChat = normalizeLegacyChatDocument(legacyChat, legacySummary.id);
            let stored = await fetchEncryptedChatDocument(resolvedUserId, legacySummary.id);
            if (!stored) {
              await putEncryptedChatDocument(resolvedUserId, legacySummary.id, encryptChatDocument({
                ...normalizedLegacyChat,
                userWrapKey: wrapKey,
              }));
              stored = await fetchEncryptedChatDocument(resolvedUserId, legacySummary.id);
            }
            if (!stored || stored.chatId !== legacySummary.id) throw new Error('Encrypted copy is missing.');
            const copy = decryptChatDocument(stored, wrapKey);
            if (JSON.stringify(copy.messages) !== JSON.stringify(normalizedLegacyChat.messages) ||
                JSON.stringify(copy.piiParameters) !== JSON.stringify(normalizedLegacyChat.piiParameters)) {
              throw new Error('Encrypted chat copy differs from the source. Migration paused.');
            }
            encryptedHistoryItems.push({
              id: legacySummary.id,
              title: legacySummary.title || DEFAULT_CHAT_HISTORY_TITLE,
              createdAt: normalizedLegacyChat.createdAt,
              updatedAt: normalizedLegacyChat.updatedAt,
              parentChatId: normalizedLegacyChat.parentChatId ?? null,
              branchedFromMessageId: normalizedLegacyChat.branchedFromMessageId ?? null,
              isPinned: Boolean(legacySummary.isPinned),
              pinnedAt: legacySummary.isPinned ? legacySummary.pinnedAt ?? null : null,
            });
            console.info('[ChatHistory] migrated legacy chat to encrypted storage', {
              userId: shortId(resolvedUserId),
              chatId: shortId(legacySummary.id),
              index: index + 1,
              total: legacyHistory.length,
            });
          } catch (err: any) {
            console.warn('[ChatHistory] encrypted migration chat copy failed', {
              userId: shortId(resolvedUserId),
              chatId: shortId(legacySummary.id),
              index: index + 1,
              total: legacyHistory.length,
              message: err instanceof Error ? err.message : 'Unknown encrypted migration error',
            });
            throw err;
          }
        }

        if (encryptedHistoryItems.length === 0) {
          throw new Error('Encrypted chat migration failed: no legacy chats could be copied.');
        }

        const now = Date.now();
        console.info('[ChatHistory] writing encrypted history index', {
          userId: shortId(resolvedUserId),
          count: encryptedHistoryItems.length,
        });
        await putEncryptedHistoryDocument(
          resolvedUserId,
          encryptChatHistoryDocument({
            revision: 1,
            createdAt: encryptedHistoryItems[0]?.createdAt ?? now,
            updatedAt: Math.max(...encryptedHistoryItems.map((item) => item.updatedAt), now),
            items: encryptedHistoryItems,
            userWrapKey: wrapKey,
          })
        );

        console.info('[ChatHistory] verifying encrypted migration', {
          userId: shortId(resolvedUserId),
          count: encryptedHistoryItems.length,
        });
        const verifiedHistory = await fetchEncryptedHistoryDocument(resolvedUserId);
        if (!verifiedHistory) {
          throw new Error('Encrypted chat history verification failed');
        }
        const copiedItems = decryptChatHistoryDocument(verifiedHistory, wrapKey).items;
        const copiedIds = new Set(copiedItems.map((item) => item.id));
        if (copiedItems.length !== legacyHistory.length || legacyHistory.some((item) => !copiedIds.has(item.id))) {
          throw new Error('Encrypted history verification failed. Migration paused.');
        }

        const currentLegacy = await fetchLegacyChatHistoryOnly(resolvedUserId);
        const initialVersions = new Map(legacyHistory.map((item) => [item.id, item.updatedAt]));
        if (currentLegacy.length !== initialVersions.size ||
            currentLegacy.some((item) => initialVersions.get(item.id) !== item.updatedAt)) {
          throw new Error('Legacy history changed during verification. Migration paused.');
        }
        await activateEncryptedMode(resolvedUserId);
        console.info('[ChatHistory] encrypted migration completed', {
          userId: shortId(resolvedUserId),
          count: encryptedHistoryItems.length,
        });
        return true;
      })();

      let trackedPromise: Promise<boolean>;
      trackedPromise = basePromise.finally(() => {
        if (encryptedMigrationPromisesByUser.get(resolvedUserId) === trackedPromise) {
          encryptedMigrationPromisesByUser.delete(resolvedUserId);
        }
      });
      encryptedMigrationPromisesByUser.set(resolvedUserId, trackedPromise);
      return trackedPromise;
    },
    [
      activateEncryptedMode,
      fetchEncryptedChatDocument,
      fetchEncryptedHistoryDocument,
      fetchLegacyChatHistoryOnly,
      fetchLegacyChatOnly,
      getWrapKey,
      putEncryptedChatDocument,
      putEncryptedHistoryDocument,
      serverEncryptedChatV2Enabled,
    ]
  );

  const saveEncryptedChatSnapshot = useCallback(
    async ({
      userId: resolvedUserId,
      chatId,
      messages,
      baseMessages,
      submittedUserMessage,
      completedAssistantMessage,
      title,
      parentChatId,
      branchedFromMessageId,
    }: SaveEncryptedChatSnapshotInput) => {
      if (!serverEncryptedChatV2Enabled) await migrateLegacyChatsIfNeeded(resolvedUserId);
      const wrapKey = await getWrapKey(resolvedUserId);
      const existingEncryptedChat = await fetchEncryptedChatDocument(resolvedUserId, chatId);
      const existingDecryptedChat = existingEncryptedChat
        ? decryptChatDocument(existingEncryptedChat, wrapKey)
        : null;
      const filteredMessages: EncryptedChatSnapshotMessage[] =
        submittedUserMessage && completedAssistantMessage
          ? buildEncryptedChatSnapshotMessages({
              baseMessages: baseMessages ?? messages ?? [],
              submittedUserMessage,
              completedAssistantMessage,
            })
          : (messages ?? [])
              .filter((message) => message.role === 'user' || message.role === 'assistant')
              .map((message) => ({
                id: message.id,
                role: message.role as 'user' | 'assistant',
                createdAt: message.createdAt,
                content: message.content,
                ...(typeof message.summary === 'string' && message.summary.trim().length > 0
                  ? { summary: message.summary }
                  : {}),
                metadata: message.metadata,
              }));

      if (filteredMessages.length === 0) {
        throw new Error('Encrypted chat save failed: no messages to persist');
      }

      const now = Date.now();
      const resolvedTitle = title || createHistoryTitleFromMessages(filteredMessages);
      const encryptedChat = encryptChatDocument({
        chatId,
        revision: computeNextRevision(existingDecryptedChat?.revision),
        createdAt: existingDecryptedChat?.createdAt ?? filteredMessages[0]?.createdAt ?? now,
        updatedAt: filteredMessages[filteredMessages.length - 1]?.createdAt ?? now,
        parentChatId: parentChatId ?? existingDecryptedChat?.parentChatId ?? null,
        branchedFromMessageId:
          branchedFromMessageId ?? existingDecryptedChat?.branchedFromMessageId ?? null,
        messages: filteredMessages,
        piiParameters: mergeChatPiiParameters(filteredMessages),
        userWrapKey: wrapKey,
      });
      await putEncryptedChatDocument(resolvedUserId, chatId, encryptedChat);

      const existingHistoryDocument = await fetchEncryptedHistoryDocument(resolvedUserId);
      const existingHistory = existingHistoryDocument
        ? decryptChatHistoryDocument(existingHistoryDocument, wrapKey)
        : {
            revision: 0,
            createdAt: filteredMessages[0]?.createdAt ?? now,
            updatedAt: now,
            items: [],
          };
      const existingHistoryItem = existingHistory.items.find((item) => item.id === chatId);
      const nextHistory: PlainChatHistoryDocumentV2 = {
        revision: computeNextRevision(existingHistory.revision),
        createdAt: existingHistory.createdAt || now,
        updatedAt: now,
        items: sortChatHistory([
          ...existingHistory.items.filter((item) => item.id !== chatId),
          {
            id: chatId,
            title: resolvedTitle,
            createdAt: existingHistoryItem?.createdAt ?? filteredMessages[0]?.createdAt ?? now,
            updatedAt: now,
            parentChatId: parentChatId ?? existingHistoryItem?.parentChatId ?? null,
            branchedFromMessageId:
              branchedFromMessageId ?? existingHistoryItem?.branchedFromMessageId ?? null,
            isPinned: existingHistoryItem?.isPinned ?? false,
            pinnedAt: existingHistoryItem?.isPinned ? existingHistoryItem?.pinnedAt ?? null : null,
          },
        ]) as PlainChatHistoryDocumentV2['items'],
      };
      await putEncryptedHistoryDocument(
        resolvedUserId,
        encryptChatHistoryDocument({
          ...nextHistory,
          userWrapKey: wrapKey,
        })
      );

      setForceEncryptedMode(true);
      const verifiedChat = await fetchEncryptedChatDocument(resolvedUserId, chatId);
      if (!verifiedChat) {
        throw new Error('Encrypted chat save verification failed: saved chat was not found');
      }
      const verifiedPlainChat = decryptChatDocument(verifiedChat, wrapKey);
      const verifiedMessageIds = new Set(verifiedPlainChat.messages.map((message) => message.id));
      const missingMessage = filteredMessages.find((message) => !verifiedMessageIds.has(message.id));
      if (missingMessage) {
        throw new Error(
          `Encrypted chat save verification failed: missing message ${missingMessage.id}`
        );
      }

      let verifiedHistoryItemFound = false;
      let verifiedHistoryWasMissing = false;
      for (const delay of ENCRYPTED_SAVE_VERIFY_DELAYS_MS) {
        if (delay) {
          await sleep(delay);
        }
        const verifiedHistory = await fetchEncryptedHistoryDocument(resolvedUserId);
        if (!verifiedHistory) {
          verifiedHistoryWasMissing = true;
          continue;
        }
        verifiedHistoryWasMissing = false;
        const verifiedPlainHistory = decryptChatHistoryDocument(verifiedHistory, wrapKey);
        if (verifiedPlainHistory.items.some((item) => item.id === chatId)) {
          verifiedHistoryItemFound = true;
          break;
        }
      }
      if (!verifiedHistoryItemFound) {
        if (verifiedHistoryWasMissing) {
          throw new Error('Encrypted chat save verification failed: saved history was not found');
        }
        throw new Error('Encrypted chat save verification failed: history item was not found');
      }

      setChatHistory((prev) =>
        sortChatHistory(
          prev
            .filter((item) => item.id !== chatId)
            .concat({
              id: chatId,
              title: resolvedTitle,
              createdAt: existingHistoryItem?.createdAt ?? filteredMessages[0]?.createdAt ?? now,
              updatedAt: now,
              parentChatId: parentChatId ?? existingHistoryItem?.parentChatId ?? null,
              branchedFromMessageId:
                branchedFromMessageId ?? existingHistoryItem?.branchedFromMessageId ?? null,
              isPinned: existingHistoryItem?.isPinned ?? false,
              pinnedAt: existingHistoryItem?.isPinned ? existingHistoryItem?.pinnedAt ?? null : null,
            })
        )
      );
    },
    [
      fetchEncryptedChatDocument,
      fetchEncryptedHistoryDocument,
      migrateLegacyChatsIfNeeded,
      getWrapKey,
      putEncryptedChatDocument,
      putEncryptedHistoryDocument,
      serverEncryptedChatV2Enabled,
    ]
  );

  const exportEncryptedChatArchive = useCallback(
    async (uid: string, chatId?: string, indexed = false): Promise<EncryptedChatExportPayload> => {
      if (!uid) {
        throw new Error('Missing user ID');
      }

      if (!encryptedChatV2Enabled) {
        const migrated = await migrateLegacyChatsIfNeeded(uid);
        if (!migrated) {
          throw new Error('No encrypted chats are available to export yet.');
        }
      }

      const query: Record<string, string> = { userId: uid };
      if (indexed) query.inventory = 'indexed';
      if (chatId) {
        query.chatId = chatId;
      }

      const { url, headers } = await buildSignedQueryUrl('/v2/chat-export', query, 'chat_export');
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          ...headers,
          Accept: 'application/json',
        },
      });
      const responseText = await res.text();
      const payload = responseText
        ? (JSON.parse(responseText) as EncryptedChatExportPayload & { error?: string; message?: string })
        : null;

      if (!res.ok) {
        throw new Error(
          payload?.error ||
            payload?.message ||
            resolveApiErrorMessage(responseText, `Failed to export encrypted chats (${res.status})`)
        );
      }

      if (!payload || payload.format !== (indexed ? 'pryv.indexed_encrypted_chat_export.v1' : 'pryv.encrypted_chat_export.v1')) {
        throw new Error('Encrypted chat export returned an unexpected payload.');
      }

      if (payload.missingChatIds?.length || payload.missing_chat_ids?.length) {
        throw new Error('The export is missing chats. Retry when all chats are available.');
      }
      return payload;
    },
    [buildSignedQueryUrl, encryptedChatV2Enabled, migrateLegacyChatsIfNeeded]
  );

  const createRecoveryBackup = useCallback(async (uid: string) => {
    const source = await exportEncryptedChatArchive(uid, undefined, true);
    const wrapKey = await getWrapKey(uid);
    if (uid !== activeUserRef.current) throw new Error('Account changed during export.');
    return createOfflineBackup(source, uid, wrapKey);
  }, [exportEncryptedChatArchive, getWrapKey]);

  const fetchChatHistory = useCallback(async (uid: string, options?: { force?: boolean }) => {
    if (!uid) return;
    if (activeUserRef.current !== uid) {
      return;
    }

    if (readAuthDecision.status === 'pending') {
      return;
    }
    if (readAuthDecision.status === 'blocked') {
      setError(readAuthDecision.message);
      throw new Error(readAuthDecision.message);
    }

    const force = options?.force === true;
    const now = Date.now();

    if (
      !force &&
      lastFetchedUserRef.current === uid &&
      now - lastFetchedAtRef.current < MIN_FETCH_INTERVAL_MS
    ) {
      return;
    }

    if (historyRequestRef.current) {
      return historyRequestRef.current;
    }

    const requestPromise = (async () => {
      const isActiveUser = () => activeUserRef.current === uid;
      setIsLoading(true);
      setError(null);

      let lastError: Error | null = null;

      for (const delay of RETRY_DELAYS_MS) {
        if (delay) {
          await sleep(delay);
        }

        try {
          if (!encryptedChatV2Enabled) {
            const legacyHistory = await fetchLegacyChatHistoryOnly(uid);
            console.info('[ChatHistory] fetch result', {
              userId: shortId(uid),
              encryptedChatV2Enabled,
              legacyItems: legacyHistory.length,
            });

            if (!isActiveUser()) {
              return;
            }

            setChatHistory((prev) => mergeServerHistoryWithOptimistic(legacyHistory, prev));
            lastFetchedUserRef.current = uid;
            lastFetchedAtRef.current = Date.now();
            setError(null);
            return;
          }

          const migrated = await migrateLegacyChatsIfNeeded(uid);
          const wrapKey = await getWrapKey(uid);
          const encryptedDocument = await fetchEncryptedHistoryDocument(uid);
          const decryptedHistory = encryptedDocument
            ? decryptChatHistoryDocument(encryptedDocument, wrapKey)
            : { revision: 0, createdAt: now, updatedAt: now, items: [] };
          console.info('[ChatHistory] fetch result', {
            userId: shortId(uid),
            encryptedChatV2Enabled,
            migrated,
            encryptedItems: decryptedHistory.items.length,
          });

          if (!isActiveUser()) {
            return;
          }

          const normalizedHistory = sortChatHistory(
            decryptedHistory.items.map((item) => ({
              id: item.id,
              title: item.title || DEFAULT_CHAT_HISTORY_TITLE,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              parentChatId: item.parentChatId ?? null,
              branchedFromMessageId: item.branchedFromMessageId ?? null,
              isPinned: item.isPinned,
              pinnedAt: item.isPinned ? item.pinnedAt ?? null : null,
            }))
          );

          if (!migrated && normalizedHistory.length === 0) {
            const legacyHistory = await fetchLegacyChatHistoryOnly(uid);
            if (!legacyHistory.length) {
              setForceEncryptedMode(true);
            }
            setChatHistory((prev) => mergeServerHistoryWithOptimistic(legacyHistory, prev));
          } else {
            setForceEncryptedMode(true);
            setChatHistory((prev) => mergeServerHistoryWithOptimistic(normalizedHistory, prev));
          }
          lastFetchedUserRef.current = uid;
          lastFetchedAtRef.current = Date.now();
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
  }, [
    encryptedChatV2Enabled,
    fetchEncryptedHistoryDocument,
    fetchLegacyChatHistoryOnly,
    getWrapKey,
    migrateLegacyChatsIfNeeded,
    readAuthDecision,
  ]);

  const fetchChat = useCallback(
    async (uid: string, chatId: string): Promise<ChatPayload | null> => {
      if (activeUserRef.current !== uid) {
        return null;
      }
      if (readAuthDecision.status === 'pending') {
        return null;
      }
      if (readAuthDecision.status === 'blocked') {
        setError(readAuthDecision.message);
        return null;
      }
      try {
        if (!encryptedChatV2Enabled) {
          const legacyChat = await fetchLegacyChatOnly(uid, chatId);
          if (legacyChat?.piiParameters) {
            cacheChatPiiParameters(chatId, legacyChat.piiParameters);
          }
          return legacyChat;
        }

        const wrapKey = await getWrapKey(uid);
        let encryptedDocument = await fetchEncryptedChatDocument(uid, chatId);
        if (!encryptedDocument) {
          await migrateLegacyChatsIfNeeded(uid);
          encryptedDocument = await fetchEncryptedChatDocument(uid, chatId);
        }
        const decryptedDocument = encryptedDocument
          ? decryptChatDocument(encryptedDocument, wrapKey)
          : null;
        const data =
          decryptedDocument ||
          (() => {
            throw new Error('Encrypted chat not found');
          })();

        setForceEncryptedMode(true);
        if (chatId && data?.piiParameters) {
          setPiiParametersByChatId((prev) => ({
            ...prev,
            [chatId]: {
              ...(prev[chatId] || {}),
              ...data.piiParameters,
            },
          }));
        }

        return {
          messages: data.messages.map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            createdAt: message.createdAt,
            ...(message.summary ? { summary: message.summary } : {}),
          })),
          piiParameters: data.piiParameters,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
          parentChatId: data.parentChatId ?? null,
          branchedFromMessageId: data.branchedFromMessageId ?? null,
        };
      } catch (err: any) {
        if (activeUserRef.current === uid) {
          setError(err.message || 'Failed to load chat');
        }
        return null;
      }
    },
    [
      cacheChatPiiParameters,
      encryptedChatV2Enabled,
      fetchEncryptedChatDocument,
      fetchLegacyChatOnly,
      getWrapKey,
      migrateLegacyChatsIfNeeded,
      readAuthDecision,
    ]
  );

  const setChatPinned = useCallback(
    async (uid: string, chatId: string, pinned: boolean): Promise<PinResult> => {
      const wrapKey = await getWrapKey(uid);
      const encryptedHistory = await fetchEncryptedHistoryDocument(uid);
      if (!encryptedHistory) {
        throw new Error('Encrypted chat history not found');
      }
      const decryptedHistory = decryptChatHistoryDocument(encryptedHistory, wrapKey);
      const nextPinnedCount = decryptedHistory.items.filter((item) =>
        item.id === chatId ? pinned : item.isPinned
      ).length;
      if (pinned && nextPinnedCount > MAX_PINNED_CHATS) {
        const error: Error & { code?: string; maxPinnedChats?: number } = new Error(
          `You can pin up to ${MAX_PINNED_CHATS} chats`
        );
        error.code = 'MAX_PINNED_CHATS_REACHED';
        error.maxPinnedChats = MAX_PINNED_CHATS;
        throw error;
      }

      const now = Date.now();
      const nextHistory: PlainChatHistoryDocumentV2 = {
        revision: computeNextRevision(decryptedHistory.revision),
        createdAt: decryptedHistory.createdAt || now,
        updatedAt: now,
        items: decryptedHistory.items.map((item) =>
          item.id === chatId
            ? {
                ...item,
                isPinned: pinned,
                pinnedAt: pinned ? now : null,
                updatedAt: now,
              }
            : item
        ),
      };

      await putEncryptedHistoryDocument(
        uid,
        encryptChatHistoryDocument({
          ...nextHistory,
          userWrapKey: wrapKey,
        })
      );

      const normalizedPinnedAt = pinned ? now : null;
      const result: PinResult = {
        chatId,
        isPinned: pinned,
        pinnedAt: normalizedPinnedAt,
        pinnedCount: nextPinnedCount,
        maxPinnedChats: MAX_PINNED_CHATS,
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

      return result;
    },
    [fetchEncryptedHistoryDocument, getWrapKey, putEncryptedHistoryDocument]
  );

  const deleteChat = useCallback(
    async (uid: string, chatId: string): Promise<void> => {
      const url = buildTeeEnclaveUrl('/chat');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const signed = await buildSignedHeaders('chat_delete');
      const res = await fetch(url, {
        method: 'DELETE',
        headers: signed.headers,
        body: JSON.stringify({
          userId: uid,
          chatId,
          walletAddress: signed.walletAddress,
          authMessage: signed.authMessage,
          signature: signed.signature,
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
    [buildSignedHeaders]
  );

  const deleteAllChats = useCallback(
    async (uid: string): Promise<void> => {
      const url = buildTeeEnclaveUrl('/chats');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const signed = await buildSignedHeaders('chat_history_delete');
      const res = await fetch(url, {
        method: 'DELETE',
        headers: signed.headers,
        body: JSON.stringify({
          userId: uid,
          walletAddress: signed.walletAddress,
          authMessage: signed.authMessage,
          signature: signed.signature,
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
    [buildSignedHeaders]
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
          parentChatId:
            chat.parentChatId === undefined
              ? existingIndex >= 0
                ? prev[existingIndex].parentChatId ?? null
                : null
              : chat.parentChatId,
          branchedFromMessageId:
            chat.branchedFromMessageId === undefined
              ? existingIndex >= 0
                ? prev[existingIndex].branchedFromMessageId ?? null
                : null
              : chat.branchedFromMessageId,
        };

        if (existingIndex >= 0) {
          next[existingIndex] = {
            ...prev[existingIndex],
            ...safeChat,
          };
        } else {
          next.unshift(safeChat);
        }

        return sortChatHistory(next);
      });
    },
    []
  );

  const updateLocalChatTitle = useCallback((chatId: string, title: string) => {
    if (!chatId) return;
    const normalizedTitle = title.trim();
    if (!normalizedTitle) return;
    setChatHistory((prev) =>
      sortChatHistory(
        prev.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                title: normalizedTitle,
              }
            : chat
        )
      )
    );
  }, []);

  return {
    chatHistory,
    isLoading,
    error,
    encryptedChatV2Enabled,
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
    exportEncryptedChatArchive,
    createRecoveryBackup,
    saveEncryptedChatSnapshot,
  };
}
