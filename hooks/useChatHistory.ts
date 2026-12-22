/**
 * Encrypted Chat History Hook
 * Uses encrypted chat v2 storage as the canonical client path and migrates legacy chats when needed.
 */

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { buildTeeEnclaveUrl } from '@/constants/api';
import {
  buildAuthMessage,
  buildWalletAuthHeaders,
} from '@/utils/api';
import type { PiiSegment } from '@/utils/piiSegments';
import { useAccount } from '@/providers/AccountProvider';
import { createOfflineBackup } from '@/lib/chat/recoveryBackup';
import { bindAuthMessageToBody, EXPORT_PAGE_SIZE, readExportPages, StorageApiError } from '@/lib/chat/accountKeys';
import { isVerifiedOnlyBuild, LEGACY_CHATS_NEED_MIGRATION, verifiedOnlyActivationAllowed } from '@/lib/pii/inferencePolicy';
import { getChatKeyring, invalidateChatKeyring, STORAGE_UPGRADED_MESSAGE } from '@/lib/chat/accountKeysClient';
import { resolveMobileChatReadAuthState } from '@/lib/chat/authReadiness';
import {
  buildEncryptedChatSnapshotMessages,
  computeNextRevision,
  createHistoryTitleFromMessages,
  decryptChatDocument,
  isAccountFormatDocument,
  isChatDocumentVersionV2,
  decryptChatHistoryDocument,
  encryptChatDocument,
  encryptChatHistoryDocument,
  mergeChatMessagesById,
  mergeChatPiiParameters,
  storedRevision,
  type ChatKeyring,
  type PlainChatMessage,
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
  // The answer was stopped. Nothing is saved if that would delete stored messages, as after an edit:
  // the turns that an edited question replaces stay stored until it has a complete answer.
  onlyAdds?: boolean;
  // When the request behind this save started (defaults to the submitted message's createdAt):
  // a save for a request older than "Delete all chats" is skipped.
  startedAt?: number;
}

export interface UseChatHistoryReturn {
  chatHistory: ChatSummary[];
  isLoading: boolean;
  error: string | null;
  encryptedChatV2Enabled: boolean;
  fetchChatHistory: (userId: string, options?: { force?: boolean }) => Promise<void>;
  /** Null when the chat could not be read. `onNotStored` runs when the server has no such chat. */
  fetchChat: (userId: string, chatId: string, onNotStored?: () => void) => Promise<ChatPayload | null>;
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

// Storage refusals keep their status and code. When the storage epoch changed on another device
// (426 UPGRADE_REQUIRED, ACCOUNT_KEYS_NOT_ACTIVE, ACCOUNT_KEY_MISMATCH), drop the cached epoch.
const storageError = (userId: string, status: number, responseText: string, fallback: string) => {
  let payload: Record<string, unknown> = {};
  try {
    payload = (JSON.parse(responseText) as Record<string, unknown> | null) ?? {};
  } catch {}
  const { error: _error, code, ...details } = payload;
  const resolvedCode = typeof code === 'string' ? code : null;
  if (status === 426 || resolvedCode?.startsWith('ACCOUNT_KEY')) invalidateChatKeyring(userId);
  // A rate limit (429 RATE_LIMITED) says how long to wait: show it.
  const wait = Math.max(Math.ceil(Number(details.retryAfter)) || 1, 1);
  const message = status === 426
    ? STORAGE_UPGRADED_MESSAGE
    : status === 429
      ? `Chat storage is busy. Try again in ${wait} s.`
      : resolveApiErrorMessage(responseText, fallback);
  return new StorageApiError(message, status, resolvedCode, details);
};

const isRevisionConflict = (error: unknown) => error instanceof StorageApiError && error.code === 'REVISION_CONFLICT';

// Write once more in the format a changed storage epoch requires.
const isStorageEpochChange = (error: unknown) =>
  error instanceof StorageApiError && (error.status === 426 || !!error.code?.startsWith('ACCOUNT_KEY'));

// The stored revision a chat's in-memory messages were loaded from (or last written at), with the
// fields a save keeps. `held`: ids of messages this session loaded or wrote, so a message it later
// drops was deleted or edited away here and is never merged back. `carried`: messages another
// device stored that this session does not show, kept in its later saves. `savedIds`: ids in the
// stored copy. `accountFormat`: the chat was seen in account format, so a legacy-format copy is a
// downgrade.
type LoadedChat = {
  revision: number;
  createdAt: number;
  parentChatId: string | null;
  branchedFromMessageId: string | null;
  held?: Set<string>;
  carried?: PlainChatMessage[];
  carriedPii?: Record<string, string>;
  savedIds?: Set<string>;
  accountFormat?: boolean;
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
  const loadedChatsRef = useRef(new Map<string, LoadedChat>());
  // Deleted in this session: a save landing later would upload them again.
  const deletedChatIdsRef = useRef(new Set<string>());
  const deletedAllAtRef = useRef(0);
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
  // Verified-only builds require encrypted chat V2 and never use legacy plaintext chat routes.
  const encryptedChatV2Enabled =
    isVerifiedOnlyBuild() || forceEncryptedMode || serverEncryptedChatV2Enabled || canUseEncryptedChatV2;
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
      throw new Error('Sign in again to use encrypted chat.');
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
    loadedChatsRef.current.clear();
    deletedChatIdsRef.current.clear();
    deletedAllAtRef.current = 0;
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

  // `boundBody`: the exact body bytes a body-bound action signs (docs/ACCOUNT_KEYS.md section 9).
  const buildSignedHeaders = useCallback(
    async (action: string, boundBody?: string) => {
      const resolvedWalletAddress = walletAddress?.trim();
      if (!resolvedWalletAddress || !signMessage) {
        throw new Error('Wallet signing is not available');
      }
      const authMessage = boundBody === undefined ? buildAuthMessage(action) : bindAuthMessageToBody(buildAuthMessage(action), boundBody);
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
      return {
        url: requestUrl.toString(),
        headers: signed.headers,
      };
    },
    [buildSignedHeaders]
  );

  // Keys for both storage formats (docs/ACCOUNT_KEYS.md section 11): the device wrap key before
  // commit, the account key once a manifest exists, and the format writes must use.
  const getWrapKey = useCallback(async (resolvedUserId: string): Promise<ChatKeyring> => {
    ensureEncryptedChatWalletSupported();
    const resolvedWalletAddress = walletAddress?.trim();
    if (!resolvedWalletAddress || !signMessage) {
      throw new Error('Wallet signing is not available');
    }
    if (__DEV__) console.info('[ChatHistory] encrypted wrap key requested');
    try {
      const keyring = await getChatKeyring({
        walletAddress: resolvedWalletAddress,
        userHash: resolvedUserId,
        signMessage: async (message: string) => {
          if (__DEV__) console.info('[ChatHistory] encrypted key signature requested');
          const signature = await withTimeout(
            signMessage(message),
            ENCRYPTED_KEY_SIGNATURE_TIMEOUT_MS,
            'Approve the encrypted chat key signature prompt to sync encrypted chats.'
          );
          if (__DEV__) console.info('[ChatHistory] encrypted key signature completed');
          return signature;
        },
      });
      if (__DEV__) console.info('[ChatHistory] encrypted wrap key ready');
      return keyring;
    } catch (err: any) {
      if (__DEV__) console.warn('[ChatHistory] encrypted wrap key failed');
      throw err;
    }
  }, [ensureEncryptedChatWalletSupported, signMessage, walletAddress]);

  const fetchEncryptedHistoryDocument = useCallback(
    async (resolvedUserId: string, fresh = false): Promise<EncryptedChatHistoryDocumentV2 | null> => {
      const { url, headers } = await buildSignedQueryUrl(
        '/v2/chat-history',
        { userId: resolvedUserId, ...(fresh ? { fresh: '1' } : {}) },
        'chat_history_read'
      );
      const res = await fetch(url, {
        method: 'GET',
        headers,
      });
      if (res.status === 404) {
        if (__DEV__) console.info('[ChatHistory] encrypted history not found');
        return null;
      }
      const responseText = await res.text();
      if (!res.ok) {
        if (__DEV__) console.warn('[ChatHistory] encrypted history read failed');
        throw new Error(resolveApiErrorMessage(responseText, `Failed to load encrypted chat history (${res.status})`));
      }
      const payload = JSON.parse(responseText) as { document?: EncryptedChatHistoryDocumentV2 };
      if (__DEV__) console.info('[ChatHistory] encrypted history loaded');
      if (!payload.document || !isChatDocumentVersionV2(payload.document.version) || !Array.isArray(payload.document.items)) {
        throw new Error('Invalid encrypted history response.');
      }
      return payload.document;
    },
    [buildSignedQueryUrl]
  );

  const fetchEncryptedChatDocument = useCallback(
    async (resolvedUserId: string, chatId: string, fresh = false): Promise<EncryptedChatDocumentV2 | null> => {
      const { url, headers } = await buildSignedQueryUrl(
        '/v2/chat',
        { userId: resolvedUserId, chatId, ...(fresh ? { fresh: '1' } : {}) },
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
    async (resolvedUserId: string, chatId: string, document: EncryptedChatDocumentV2, expectedRevision: number) => {
      const url = buildTeeEnclaveUrl('/v2/chat');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      // Body-bound: the signature covers these exact bytes; the wallet auth goes in headers.
      const body = JSON.stringify({ userId: resolvedUserId, chatId, document, expectedRevision });
      const signed = await buildSignedHeaders('chat_write', body);
      const res = await fetch(url, { method: 'PUT', headers: signed.headers, body });
      const responseText = await res.text();
      if (!res.ok) {
        throw storageError(resolvedUserId, res.status, responseText, `Failed to save encrypted chat (${res.status})`);
      }
    },
    [buildSignedHeaders]
  );

  const putEncryptedHistoryDocument = useCallback(
    async (resolvedUserId: string, document: EncryptedChatHistoryDocumentV2, expectedRevision: number) => {
      const url = buildTeeEnclaveUrl('/v2/chat-history');
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const body = JSON.stringify({ userId: resolvedUserId, document, expectedRevision });
      const signed = await buildSignedHeaders('chat_history_write', body);
      const res = await fetch(url, { method: 'PUT', headers: signed.headers, body });
      const responseText = await res.text();
      if (!res.ok) {
        throw storageError(resolvedUserId, res.status, responseText, `Failed to save encrypted chat history (${res.status})`);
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
      const body = JSON.stringify({ userId: resolvedUserId });
      const signed = await buildSignedHeaders('chat_mode_activate', body);
      const res = await fetch(url, { method: 'POST', headers: signed.headers, body });
      const responseText = await res.text();
      if (!res.ok) {
        throw new Error(resolveApiErrorMessage(responseText, `Failed to activate encrypted chat mode (${res.status})`));
      }
      setForceEncryptedMode(true);
      await refreshUser();
    },
    [buildSignedHeaders, refreshUser]
  );

  // Verified-only builds never request legacy plaintext chats: a verified-only TEE refuses the
  // routes, and history loading must not fail on them. There are none to read there.
  const fetchLegacyChatHistoryOnly = useCallback(
    async (resolvedUserId: string): Promise<ChatSummary[]> => {
      if (isVerifiedOnlyBuild()) return [];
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
        if (__DEV__) console.warn('[ChatHistory] legacy history read failed');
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
      if (__DEV__) console.info('[ChatHistory] legacy history loaded');
      return normalized;
    },
    [buildSignedQueryUrl]
  );

  const fetchLegacyChatOnly = useCallback(
    async (resolvedUserId: string, chatId: string): Promise<ChatPayload | null> => {
      if (isVerifiedOnlyBuild()) return null;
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
        if (__DEV__) console.info('[ChatHistory] migration already running; waiting for existing migration');
        return existingPromise;
      }

      const basePromise = (async () => {
        // Verified-only builds never read legacy plaintext chats (they are unavailable there). They
        // activate encrypted chat V2 when history first loads, before the first prompt, and only
        // when no legacy chats remain: activation must not strand them.
        if (isVerifiedOnlyBuild()) {
          if (!serverEncryptedChatV2Enabled) {
            if (!verifiedOnlyActivationAllowed(user)) throw new Error(LEGACY_CHATS_NEED_MIGRATION);
            await activateEncryptedMode(resolvedUserId);
          }
          setForceEncryptedMode(true);
          return true;
        }
        // Without the user record the server's encrypted-chat flag is unknown: an account is
        // encrypted-only once the flag was ever set, so nothing legacy is read or migrated.
        if (!user) throw new Error('Account details are unavailable. Try again.');
        // /user reports the enforced encrypted-only state. Once it is on, only the V2 paths are
        // used: nothing legacy is read or migrated, so chats deleted in V2 never come back.
        if (serverEncryptedChatV2Enabled) return true;
        const existingEncrypted = await fetchEncryptedHistoryDocument(resolvedUserId);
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
            const copy = decryptChatDocument(chat, wrapKey, chatId);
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
          if (__DEV__) console.info('[ChatHistory] migration skipped; no legacy history');
          setForceEncryptedMode(true);
          if (!serverEncryptedChatV2Enabled) {
            await activateEncryptedMode(resolvedUserId);
          }
          return true;
        }
        if (__DEV__) console.info('[ChatHistory] migrating legacy history to encrypted storage');

        const wrapKey = await getWrapKey(resolvedUserId);
        const encryptedHistoryItems: PlainChatHistoryDocumentV2['items'] = [];

        for (const legacySummary of legacyHistory) {
          try {
            if (__DEV__) console.info('[ChatHistory] loading legacy chat for encrypted migration');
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
              }), 0);
              stored = await fetchEncryptedChatDocument(resolvedUserId, legacySummary.id);
            }
            if (!stored || stored.chatId !== legacySummary.id) throw new Error('Encrypted copy is missing.');
            const copy = decryptChatDocument(stored, wrapKey, legacySummary.id);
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
            if (__DEV__) console.info('[ChatHistory] migrated legacy chat to encrypted storage');
          } catch (err: any) {
            if (__DEV__) console.warn('[ChatHistory] encrypted migration chat copy failed');
            throw err;
          }
        }

        if (encryptedHistoryItems.length === 0) {
          throw new Error('Encrypted chat migration failed: no legacy chats could be copied.');
        }

        const now = Date.now();
        if (__DEV__) console.info('[ChatHistory] writing encrypted history index');
        await putEncryptedHistoryDocument(
          resolvedUserId,
          encryptChatHistoryDocument({
            revision: 1,
            createdAt: encryptedHistoryItems[0]?.createdAt ?? now,
            updatedAt: Math.max(...encryptedHistoryItems.map((item) => item.updatedAt), now),
            items: encryptedHistoryItems,
            userWrapKey: wrapKey,
          }),
          0
        );

        if (__DEV__) console.info('[ChatHistory] verifying encrypted migration');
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
        if (__DEV__) console.info('[ChatHistory] encrypted migration completed');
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
      user,
    ]
  );

  const saveEncryptedChatSnapshotOnce = useCallback(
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
      onlyAdds,
    }: SaveEncryptedChatSnapshotInput) => {
      if (!serverEncryptedChatV2Enabled) await migrateLegacyChatsIfNeeded(resolvedUserId);
      // Text from a sealed reply that broke off is shown as incomplete and never saved.
      const persistable = (message?: { metadata?: Record<string, any> } | null) =>
        !message?.metadata?.localOnly && !message?.metadata?.incomplete;
      const savedBaseMessages = baseMessages?.filter(persistable);
      const savedMessages = messages?.filter(persistable);
      const wrapKey = await getWrapKey(resolvedUserId);
      const filteredMessages: EncryptedChatSnapshotMessage[] =
        submittedUserMessage && completedAssistantMessage && persistable(completedAssistantMessage)
          ? buildEncryptedChatSnapshotMessages({
              baseMessages: savedBaseMessages ?? savedMessages ?? [],
              submittedUserMessage,
              completedAssistantMessage,
            })
          : (savedMessages ?? [])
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
      const localPii = mergeChatPiiParameters(filteredMessages);
      const buildChat = (chatMessages: PlainChatMessage[], piiParameters: Record<string, string>, expectedRevision: number, base: LoadedChat) =>
        encryptChatDocument({
          chatId,
          revision: computeNextRevision(expectedRevision),
          createdAt: base.createdAt,
          updatedAt: filteredMessages[filteredMessages.length - 1]?.createdAt ?? now,
          parentChatId: base.parentChatId,
          branchedFromMessageId: base.branchedFromMessageId,
          messages: chatMessages,
          piiParameters,
          userWrapKey: wrapKey,
        });
      // Conditional on the revision these messages were loaded from (0: never stored, a branch
      // for example), not on a read taken just before writing, so a save from another device is
      // merged instead of overwritten (docs/ACCOUNT_KEYS.md section 11).
      const loaded = loadedChatsRef.current.get(chatId);
      const base: LoadedChat = {
        revision: loaded?.revision ?? 0,
        createdAt: loaded?.createdAt ?? filteredMessages[0]?.createdAt ?? now,
        parentChatId: parentChatId ?? loaded?.parentChatId ?? null,
        branchedFromMessageId: branchedFromMessageId ?? loaded?.branchedFromMessageId ?? null,
      };
      const localIds = new Set(filteredMessages.map((message) => message.id));
      // Held by this session and gone from its messages: deleted or edited away here.
      const removed = new Set([...(loaded?.held ?? [])].filter((id) => !localIds.has(id)));
      const held = new Set([...(loaded?.held ?? []), ...localIds]);
      const carried = (loaded?.carried ?? []).filter((message) => !localIds.has(message.id) && !removed.has(message.id));
      const savedIds = new Set([...carried.map((message) => message.id), ...localIds]);
      if (onlyAdds && [...(loaded?.savedIds ?? [])].some((id) => !savedIds.has(id))) return;
      const writesAccount = wrapKey.writeFormat === 'account';
      try {
        await putEncryptedChatDocument(
          resolvedUserId,
          chatId,
          buildChat(mergeChatMessagesById<PlainChatMessage>(carried, filteredMessages), { ...loaded?.carriedPii, ...localPii }, base.revision, base),
          base.revision
        );
        loadedChatsRef.current.set(chatId, {
          ...base,
          revision: computeNextRevision(base.revision),
          held,
          carried,
          carriedPii: loaded?.carriedPii,
          savedIds,
          accountFormat: Boolean(loaded?.accountFormat) || writesAccount,
        });
      } catch (error) {
        if (!isRevisionConflict(error)) throw error;
        // Read past the server caches, merge by message id (the local copy wins) and retry once.
        const latest = await fetchEncryptedChatDocument(resolvedUserId, chatId, true);
        const expected = storedRevision(latest);
        // A real conflict means storage moved past the revision this session loaded or wrote. An
        // older or equal one (a forged 409, a stale or replayed copy), or a wallet-format copy of
        // a chat seen in account format, is merged with nothing.
        if (loaded && expected <= loaded.revision) {
          throw new Error('Chat storage answered with an older copy of this chat. Nothing was saved. Try again.');
        }
        if (loaded?.accountFormat && latest && !isAccountFormatDocument(latest)) {
          throw new Error('Chat storage answered with this chat in the older wallet format. Nothing was saved.');
        }
        const stored = latest ? decryptChatDocument(latest, wrapKey, chatId) : null;
        // Never merge back what this session deleted or edited away.
        const storedKept = (stored?.messages ?? []).filter((message) => !removed.has(message.id));
        const merged = mergeChatMessagesById<PlainChatMessage>(storedKept, filteredMessages);
        await putEncryptedChatDocument(
          resolvedUserId,
          chatId,
          buildChat(
            merged,
            { ...stored?.piiParameters, ...localPii },
            expected,
            {
              ...base,
              createdAt: stored?.createdAt ?? base.createdAt,
              parentChatId: parentChatId ?? stored?.parentChatId ?? base.parentChatId,
              branchedFromMessageId: branchedFromMessageId ?? stored?.branchedFromMessageId ?? base.branchedFromMessageId,
            }
          ),
          expected
        );
        // Advance to the merged revision. Messages from other devices that this session does not
        // show are carried into its later saves, so none is dropped without a conflict.
        loadedChatsRef.current.set(chatId, {
          ...base,
          createdAt: stored?.createdAt ?? base.createdAt,
          revision: computeNextRevision(expected),
          held,
          carried: merged.filter((message) => !localIds.has(message.id)),
          carriedPii: stored?.piiParameters,
          savedIds: new Set(merged.map((message) => message.id)),
          accountFormat: Boolean(loaded?.accountFormat) || (latest ? isAccountFormatDocument(latest) : false) || writesAccount,
        });
      }

      // History: fresh read, conditional write, one retry on conflict.
      let existingHistoryItem: PlainChatHistoryDocumentV2['items'][number] | undefined;
      for (let attempt = 0; ; attempt += 1) {
        const existingHistoryDocument = await fetchEncryptedHistoryDocument(resolvedUserId, true);
        const existingHistory = existingHistoryDocument
          ? decryptChatHistoryDocument(existingHistoryDocument, wrapKey)
          : {
              revision: 0,
              createdAt: filteredMessages[0]?.createdAt ?? now,
              updatedAt: now,
              items: [],
            };
        existingHistoryItem = existingHistory.items.find((item) => item.id === chatId);
        const nextHistory: PlainChatHistoryDocumentV2 = {
          revision: computeNextRevision(storedRevision(existingHistoryDocument)),
          createdAt: existingHistory.createdAt || now,
          updatedAt: now,
          items: sortChatHistory([
            ...existingHistory.items.filter((item) => item.id !== chatId),
            {
              id: chatId,
              title: resolvedTitle,
              createdAt: existingHistoryItem?.createdAt ?? filteredMessages[0]?.createdAt ?? now,
              updatedAt: now,
              parentChatId: parentChatId ?? existingHistoryItem?.parentChatId ?? base.parentChatId,
              branchedFromMessageId:
                branchedFromMessageId ?? existingHistoryItem?.branchedFromMessageId ?? base.branchedFromMessageId,
              isPinned: existingHistoryItem?.isPinned ?? false,
              pinnedAt: existingHistoryItem?.isPinned ? existingHistoryItem?.pinnedAt ?? null : null,
            },
          ]) as PlainChatHistoryDocumentV2['items'],
        };
        try {
          await putEncryptedHistoryDocument(
            resolvedUserId,
            encryptChatHistoryDocument({
              ...nextHistory,
              userWrapKey: wrapKey,
            }),
            storedRevision(existingHistoryDocument)
          );
          break;
        } catch (error) {
          if (attempt > 0 || !isRevisionConflict(error)) throw error;
        }
      }

      setForceEncryptedMode(true);
      const verifiedChat = await fetchEncryptedChatDocument(resolvedUserId, chatId, true);
      if (!verifiedChat) {
        throw new Error('Encrypted chat save verification failed: saved chat was not found');
      }
      const verifiedPlainChat = decryptChatDocument(verifiedChat, wrapKey, chatId);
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
        const verifiedHistory = await fetchEncryptedHistoryDocument(resolvedUserId, true);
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

      const savedItem = existingHistoryItem;
      setChatHistory((prev) =>
        sortChatHistory(
          prev
            .filter((item) => item.id !== chatId)
            .concat({
              id: chatId,
              title: resolvedTitle,
              createdAt: savedItem?.createdAt ?? filteredMessages[0]?.createdAt ?? now,
              updatedAt: now,
              parentChatId: parentChatId ?? savedItem?.parentChatId ?? base.parentChatId,
              branchedFromMessageId:
                branchedFromMessageId ?? savedItem?.branchedFromMessageId ?? base.branchedFromMessageId,
              isPinned: savedItem?.isPinned ?? false,
              pinnedAt: savedItem?.isPinned ? savedItem?.pinnedAt ?? null : null,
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

  // 426 or ACCOUNT_KEY*: the storage epoch changed on another device, so re-read it and write once
  // more in the format it requires. A revision conflict is merged inside the save.
  const saveEncryptedChatSnapshot = useCallback(
    async (input: SaveEncryptedChatSnapshotInput) => {
      // A save for a chat deleted in this session, or for a request that started before "Delete
      // all chats", would upload again what the user deleted.
      if (deletedChatIdsRef.current.has(input.chatId)) return;
      const startedAt = input.startedAt ?? input.submittedUserMessage?.createdAt;
      const deletedAllAt = deletedAllAtRef.current;
      if (deletedAllAt && startedAt !== undefined && startedAt <= deletedAllAt) return;
      // Messages from before "Delete all chats" were deleted with it, even in a chat still open on
      // screen: a later save in that chat never uploads them again.
      if (deletedAllAt) {
        const kept = (messages?: ChatMessage[]) => messages?.filter((message) => !(message.createdAt <= deletedAllAt));
        input = { ...input, baseMessages: kept(input.baseMessages), messages: kept(input.messages) };
        if (!input.submittedUserMessage && !input.messages?.length) return;
      }
      try {
        return await saveEncryptedChatSnapshotOnce(input);
      } catch (error) {
        if (!isStorageEpochChange(error)) throw error;
        invalidateChatKeyring(input.userId);
        return saveEncryptedChatSnapshotOnce(input);
      }
    },
    [saveEncryptedChatSnapshotOnce]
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

      type ExportPage = EncryptedChatExportPayload & { nextCursor?: string | null };
      const fetchPage = async (cursor: string | null): Promise<ExportPage | null> => {
        const query: Record<string, string> = { userId: uid };
        // The indexed export comes in pages (docs/ACCOUNT_KEYS.md section 9).
        if (indexed) {
          query.inventory = 'indexed';
          query.limit = String(EXPORT_PAGE_SIZE);
        }
        if (cursor) query.cursor = cursor;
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
        if (!res.ok) {
          throw storageError(uid, res.status, responseText, `Failed to export encrypted chats (${res.status})`);
        }
        return responseText ? (JSON.parse(responseText) as ExportPage) : null;
      };

      // Pages are joined, the history coming on the first one, within bounds: no cursor twice, no
      // empty page, at most EXPORT_MAX_PAGES pages and EXPORT_MAX_BYTES. If the account changes
      // between pages (409 EXPORT_CHANGED), the export starts again, up to three times.
      let payload: ExportPage | null = null;
      for (let attempt = 1; ; attempt += 1) {
        try {
          const { first, chats, missingChatIds } = await readExportPages(fetchPage);
          payload = first && { ...first, chats, missingChatIds };
          break;
        } catch (error) {
          if (attempt >= 3 || !(error instanceof StorageApiError && error.code === 'EXPORT_CHANGED')) throw error;
        }
      }
      if (payload) delete payload.nextCursor;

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
    const keyring = await getWrapKey(uid);
    try {
      if (uid !== activeUserRef.current) throw new Error('Account changed during export.');
      return createOfflineBackup(source, uid, keyring);
    } finally {
      keyring.walletWrapKey?.fill(0);
      keyring.account?.key.fill(0);
    }
  }, [exportEncryptedChatArchive, getWrapKey]);

  // A list read around a deletion can still name the deleted chat.
  const showServerHistory = useCallback((serverHistory: ChatSummary[]) => {
    const kept = serverHistory.filter((chat) => !deletedChatIdsRef.current.has(chat.id));
    setChatHistory((prev) => mergeServerHistoryWithOptimistic(kept, prev));
  }, []);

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
            if (__DEV__) console.info('[ChatHistory] fetch result');

            if (!isActiveUser()) {
              return;
            }

            showServerHistory(legacyHistory);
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
          if (__DEV__) console.info('[ChatHistory] fetch result');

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
            showServerHistory(legacyHistory);
          } else {
            setForceEncryptedMode(true);
            showServerHistory(normalizedHistory);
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
    showServerHistory,
  ]);

  const fetchChat = useCallback(
    async (uid: string, chatId: string, onNotStored?: () => void): Promise<ChatPayload | null> => {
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
          if (!legacyChat) onNotStored?.();
          return legacyChat;
        }

        const wrapKey = await getWrapKey(uid);
        let encryptedDocument = await fetchEncryptedChatDocument(uid, chatId);
        if (!encryptedDocument) {
          await migrateLegacyChatsIfNeeded(uid);
          encryptedDocument = await fetchEncryptedChatDocument(uid, chatId);
        }
        const decryptedDocument = encryptedDocument
          ? decryptChatDocument(encryptedDocument, wrapKey, chatId)
          : null;
        const data =
          decryptedDocument ||
          (() => {
            onNotStored?.();
            throw new Error('Encrypted chat not found');
          })();

        // Later saves of this chat are conditional on the revision its messages came from.
        loadedChatsRef.current.set(chatId, {
          revision: storedRevision(encryptedDocument),
          createdAt: data.createdAt,
          parentChatId: data.parentChatId ?? null,
          branchedFromMessageId: data.branchedFromMessageId ?? null,
          held: new Set(data.messages.map((message) => message.id)),
          savedIds: new Set(data.messages.map((message) => message.id)),
          carried: [],
          accountFormat: encryptedDocument ? isAccountFormatDocument(encryptedDocument) : false,
        });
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
      // Fresh read, conditional write, one retry on conflict.
      let now = Date.now();
      let nextPinnedCount = 0;
      for (let attempt = 0; ; attempt += 1) {
        const encryptedHistory = await fetchEncryptedHistoryDocument(uid, true);
        if (!encryptedHistory) {
          throw new Error('Encrypted chat history not found');
        }
        const decryptedHistory = decryptChatHistoryDocument(encryptedHistory, wrapKey);
        nextPinnedCount = decryptedHistory.items.filter((item) =>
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

        now = Date.now();
        const nextHistory: PlainChatHistoryDocumentV2 = {
          revision: computeNextRevision(storedRevision(encryptedHistory)),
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

        try {
          await putEncryptedHistoryDocument(
            uid,
            encryptChatHistoryDocument({
              ...nextHistory,
              userWrapKey: wrapKey,
            }),
            storedRevision(encryptedHistory)
          );
          break;
        } catch (error) {
          if (attempt > 0 || !isRevisionConflict(error)) throw error;
        }
      }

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

  // V2 accounts delete through DELETE /v2/chat and DELETE /v2/chats in every build. They carry no
  // chat content and their signature binds the exact body, so a proxy cannot point a signed delete
  // at another chat or widen it to every chat. Legacy accounts in default builds keep the legacy
  // routes, which verified-only builds never call (docs/ACCOUNT_KEYS.md sections 7, 9 and 11).
  const usesV2Deletes = encryptedChatV2Enabled || isVerifiedOnlyBuild();

  const deleteV2 = useCallback(
    async (uid: string, path: '/v2/chat' | '/v2/chats', action: 'chat_delete_v2' | 'chats_delete_v2', body: Record<string, string>) => {
      const url = buildTeeEnclaveUrl(path);
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }
      const text = JSON.stringify(body);
      const signed = await buildSignedHeaders(action, text);
      const res = await fetch(url, { method: 'DELETE', headers: signed.headers, body: text });
      const responseText = await res.text();
      if (!res.ok) {
        // 503 STORAGE_UNAVAILABLE: something was left, and repeating the delete is safe.
        throw storageError(uid, res.status, responseText, `Failed to delete (${res.status})`);
      }
    },
    [buildSignedHeaders]
  );

  // An encrypted-only account refuses the legacy delete routes (409 USE_V2_DELETE): this device's
  // account record is stale. Refresh it, so the next delete takes the V2 route.
  const legacyDeleteError = useCallback(
    async (uid: string, status: number, responseText: string, fallback: string) => {
      const error = storageError(uid, status, responseText, fallback);
      if (error.code !== 'USE_V2_DELETE') return error;
      await refreshUser().catch(() => {});
      return new Error('This account now stores encrypted chats. Delete again to remove them.');
    },
    [refreshUser]
  );

  const deleteChat = useCallback(
    async (uid: string, chatId: string): Promise<void> => {
      if (usesV2Deletes) {
        await deleteV2(uid, '/v2/chat', 'chat_delete_v2', { userId: uid, chatId });
      } else {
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
          throw await legacyDeleteError(uid, res.status, responseText, `Failed to delete chat (${res.status})`);
        }
      }

      loadedChatsRef.current.delete(chatId);
      deletedChatIdsRef.current.add(chatId);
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

      // The server does not edit the encrypted history, so drop the deleted chat from it here:
      // fresh read, conditional write, one retry on conflict (docs/ACCOUNT_KEYS.md section 11).
      if (usesV2Deletes) {
        try {
          const wrapKey = await getWrapKey(uid);
          for (let attempt = 0; ; attempt += 1) {
            const stored = await fetchEncryptedHistoryDocument(uid, true);
            if (!stored) break;
            const history = decryptChatHistoryDocument(stored, wrapKey);
            if (!history.items.some((item) => item.id === chatId)) break;
            try {
              await putEncryptedHistoryDocument(
                uid,
                encryptChatHistoryDocument({
                  ...history,
                  revision: computeNextRevision(storedRevision(stored)),
                  updatedAt: Date.now(),
                  items: history.items.filter((item) => item.id !== chatId),
                  userWrapKey: wrapKey,
                }),
                storedRevision(stored)
              );
              break;
            } catch (error) {
              if (attempt > 0 || !isRevisionConflict(error)) throw error;
            }
          }
        } catch (error) {
          const reason = error instanceof Error ? ` ${error.message}` : '';
          throw new Error(`The chat was deleted, but your chat list could not be updated. Delete it again to remove it.${reason}`);
        }
      }
    },
    [buildSignedHeaders, deleteV2, fetchEncryptedHistoryDocument, getWrapKey, legacyDeleteError, putEncryptedHistoryDocument, usesV2Deletes]
  );

  const deleteAllChats = useCallback(
    async (uid: string): Promise<void> => {
      if (usesV2Deletes) {
        // Every chat and history object goes; the account-key manifest stays, and the next save
        // starts a new history.
        await deleteV2(uid, '/v2/chats', 'chats_delete_v2', { userId: uid });
        loadedChatsRef.current.clear();
        deletedAllAtRef.current = Date.now();
      } else {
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
          throw await legacyDeleteError(uid, res.status, responseText, `Failed to delete all chats (${res.status})`);
        }
        deletedAllAtRef.current = Date.now();
      }

      setChatHistory([]);
      setPiiParametersByChatId({});
      setPiiSegmentsByChatId({});
      lastFetchedAtRef.current = 0;
      setError(null);
    },
    [buildSignedHeaders, deleteV2, legacyDeleteError, usesV2Deletes]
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
