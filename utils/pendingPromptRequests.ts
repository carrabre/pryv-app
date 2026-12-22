import AsyncStorage from '@react-native-async-storage/async-storage';
import { forgetSnapshot, readSnapshot, writeSnapshot } from '@/lib/outbox/snapshot';
import type { PromptFailureInfo } from '@/utils/promptFailure';
import type { EncryptedPromptResultEnvelope } from '@/lib/chat/encryptedV2';

const STORAGE_KEY = 'pending_prompt_requests:v1';

export type PendingPromptRequestStatus =
  | 'submitted'
  | 'accepted'
  | 'streaming'
  | 'reconnecting'
  | 'failed';

export interface PendingPromptRequest {
  requestId: string;
  userId: string;
  chatId: string;
  startedAt: number;
  updatedAt: number;
  status: PendingPromptRequestStatus;
  userMessageId?: string;
  assistantMessageId?: string;
  jobId?: string;
  requestMode?: 'stream' | 'async';
  resultEncryptionKey?: string;
  // The key_id that sealed the prompt and its inner ts (verified-only builds): after a restart, a
  // sealed 404 for the request status proves "never received" only under that key_id.
  promptKeyId?: string;
  promptTs?: number;
  replayPromptPayload?: Record<string, unknown>;
  replayUserMessage?: Record<string, unknown>;
  replayEnvelope?: EncryptedPromptResultEnvelope;
  title?: string;
  retryCount?: number;
  lastError?: string;
  errorInfo?: PromptFailureInfo;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const toFiniteNumber = (value: unknown, fallback: number): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
};

const normalizeStatus = (value: unknown): PendingPromptRequestStatus => {
  switch (value) {
    case 'accepted':
    case 'streaming':
    case 'reconnecting':
    case 'failed':
      return value;
    case 'submitted':
    default:
      return 'submitted';
  }
};

export const normalizePendingPromptRequest = (
  value: unknown
): PendingPromptRequest | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const requestId =
    typeof record.requestId === 'string' ? record.requestId.trim() : '';
  const userId = typeof record.userId === 'string' ? record.userId.trim() : '';
  const chatId = typeof record.chatId === 'string' ? record.chatId.trim() : '';
  const now = Date.now();

  if (!requestId || !userId || !chatId) {
    return null;
  }

  const startedAt = toFiniteNumber(record.startedAt, now);
  const updatedAt = toFiniteNumber(record.updatedAt, startedAt);
  const retryCount = Math.max(0, toFiniteNumber(record.retryCount, 0));

  const normalized: PendingPromptRequest = {
    requestId,
    userId,
    chatId,
    startedAt,
    updatedAt,
    status: normalizeStatus(record.status),
    retryCount,
  };

  if (typeof record.userMessageId === 'string' && record.userMessageId.trim()) {
    normalized.userMessageId = record.userMessageId.trim();
  }
  if (
    typeof record.assistantMessageId === 'string' &&
    record.assistantMessageId.trim()
  ) {
    normalized.assistantMessageId = record.assistantMessageId.trim();
  }
  if (typeof record.jobId === 'string' && record.jobId.trim()) {
    normalized.jobId = record.jobId.trim();
  }
  if (record.requestMode === 'stream' || record.requestMode === 'async') {
    normalized.requestMode = record.requestMode;
  }
  if (typeof record.resultEncryptionKey === 'string' && record.resultEncryptionKey.trim()) {
    normalized.resultEncryptionKey = record.resultEncryptionKey.trim();
  }
  if (typeof record.promptKeyId === 'string' && /^[0-9a-f]{2,128}$/.test(record.promptKeyId)) {
    normalized.promptKeyId = record.promptKeyId;
  }
  if (typeof record.promptTs === 'number' && Number.isSafeInteger(record.promptTs) && record.promptTs > 0) {
    normalized.promptTs = record.promptTs;
  }
  if (isPlainRecord(record.replayPromptPayload)) {
    normalized.replayPromptPayload = record.replayPromptPayload;
  }
  if (isPlainRecord(record.replayUserMessage)) {
    normalized.replayUserMessage = record.replayUserMessage;
  }
  if (isPlainRecord(record.replayEnvelope)) {
    normalized.replayEnvelope = record.replayEnvelope as EncryptedPromptResultEnvelope;
  }
  if (typeof record.title === 'string' && record.title.trim()) {
    normalized.title = record.title.trim();
  }
  if (typeof record.lastError === 'string' && record.lastError.trim()) {
    normalized.lastError = record.lastError.trim();
  }
  if (record.errorInfo && typeof record.errorInfo === 'object') {
    const errorInfo = record.errorInfo as Record<string, unknown>;
    const normalizedErrorInfo: PromptFailureInfo = {
      userMessage:
        typeof errorInfo.userMessage === 'string' && errorInfo.userMessage.trim()
          ? errorInfo.userMessage.trim()
          : typeof record.lastError === 'string' && record.lastError.trim()
          ? record.lastError.trim()
          : 'Generation failed. Please retry.',
    };

    if (typeof errorInfo.rawMessage === 'string' && errorInfo.rawMessage.trim()) {
      normalizedErrorInfo.rawMessage = errorInfo.rawMessage.trim();
    }
    if (typeof errorInfo.code === 'string' && errorInfo.code.trim()) {
      normalizedErrorInfo.code = errorInfo.code.trim();
    }
    if (typeof errorInfo.requestId === 'string' && errorInfo.requestId.trim()) {
      normalizedErrorInfo.requestId = errorInfo.requestId.trim();
    }
    if (typeof errorInfo.jobId === 'string' && errorInfo.jobId.trim()) {
      normalizedErrorInfo.jobId = errorInfo.jobId.trim();
    }
    if (typeof errorInfo.statusCode === 'number' && Number.isFinite(errorInfo.statusCode)) {
      normalizedErrorInfo.statusCode = errorInfo.statusCode;
    }

    normalized.errorInfo = normalizedErrorInfo;
  }

  return normalized;
};

export const sortPendingPromptRequests = (
  requests: PendingPromptRequest[]
): PendingPromptRequest[] =>
  [...requests].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }
    return b.startedAt - a.startedAt;
  });

export const mergePendingPromptRequest = (
  current: PendingPromptRequest | undefined,
  incoming: Omit<PendingPromptRequest, 'updatedAt'> & { updatedAt?: number }
): PendingPromptRequest => {
  const now = Date.now();
  return normalizePendingPromptRequest({
    ...(current || {}),
    ...incoming,
    updatedAt: incoming.updatedAt ?? now,
  }) as PendingPromptRequest;
};

export const getPendingPromptRequestForChat = (
  requests: PendingPromptRequest[],
  userId: string | undefined,
  chatId: string | undefined,
  options?: { includeFailed?: boolean }
): PendingPromptRequest | undefined => {
  const normalizedUserId = String(userId || '').trim();
  const normalizedChatId = String(chatId || '').trim();

  if (!normalizedUserId || !normalizedChatId) {
    return undefined;
  }

  const includeFailed = options?.includeFailed === true;
  return sortPendingPromptRequests(requests).find(
    (request) =>
      request.userId === normalizedUserId &&
      request.chatId === normalizedChatId &&
      (includeFailed || request.status !== 'failed')
  );
};

export const getLatestPendingPromptRequest = (
  requests: PendingPromptRequest[],
  userId: string | undefined,
  options?: { includeFailed?: boolean }
): PendingPromptRequest | undefined => {
  const normalizedUserId = String(userId || '').trim();
  if (!normalizedUserId) {
    return undefined;
  }

  const includeFailed = options?.includeFailed === true;
  return sortPendingPromptRequests(requests).find(
    (request) =>
      request.userId === normalizedUserId &&
      (includeFailed || request.status !== 'failed')
  );
};

// All read/modify/write operations share one queue, including first-launch migration.
let previous: Promise<unknown> = Promise.resolve();
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = previous.then(work);
  previous = next.then(() => undefined, () => undefined);
  return next;
}

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

async function readAccount(userId: string): Promise<PendingPromptRequest[]> {
  const raw = await readSnapshot(userId);
  if (raw === null) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Invalid retry snapshot.');
  return parsed.map((item) => {
    const entry = normalizePendingPromptRequest(item);
    if (!entry || entry.userId !== userId) throw new Error('Invalid retry record identity.');
    return entry;
  });
}

async function migrateLegacyQueue() {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (raw === null) return;
  const legacy = JSON.parse(raw);
  if (!Array.isArray(legacy)) throw new Error('Invalid legacy retry queue.');
  const byUser = new Map<string, PendingPromptRequest[]>();
  for (const item of legacy) {
    const record = normalizePendingPromptRequest(item);
    if (!record) throw new Error('Invalid legacy retry record.');
    if (record.startedAt < Date.now() - RETENTION_MS) continue;
    const entries = byUser.get(record.userId) ?? [];
    entries.push(record);
    byUser.set(record.userId, entries);
  }
  for (const [userId, entries] of byUser) {
    const current = await readAccount(userId);
    const merged = new Map([...entries, ...current].map((item) => [item.requestId, item]));
    const serialized = JSON.stringify(sortPendingPromptRequests([...merged.values()]));
    await writeSnapshot(userId, serialized);
    if (await readSnapshot(userId) !== serialized) throw new Error('Retry migration verification failed.');
  }
  await AsyncStorage.removeItem(STORAGE_KEY);
}

async function updateAccount(
  userId: string,
  update?: (entries: PendingPromptRequest[]) => PendingPromptRequest[]
): Promise<PendingPromptRequest[]> {
  if (!userId.trim()) throw new Error('Sign in before accessing pending requests.');
  return serialized(async () => {
    await migrateLegacyQueue();
    const stored = await readAccount(userId);
    const fresh = stored.filter((entry) => entry.startedAt >= Date.now() - RETENTION_MS);
    const updated = update ? update(fresh) : fresh;
    const changed = updated.length !== stored.length || updated.some((entry, i) => entry !== stored[i]);
    const next = sortPendingPromptRequests(updated);
    if (changed) {
      await writeSnapshot(userId, JSON.stringify(next));
    }
    return next;
  });
}

export const loadPendingPromptRequests = (userId: string) => updateAccount(userId);

export const upsertPendingPromptRequest = (incoming: Omit<PendingPromptRequest, 'updatedAt'>) =>
  updateAccount(incoming.userId, (entries) => {
    const existing = entries.find((entry) => entry.requestId === incoming.requestId);
    return [...entries.filter((entry) => entry !== existing), mergePendingPromptRequest(existing, incoming)];
  });

export const patchPendingPromptRequest = (
  userId: string,
  requestId: string,
  patch: Partial<PendingPromptRequest>
) => updateAccount(userId, (entries) => entries.map((entry) =>
  entry.requestId === requestId ? mergePendingPromptRequest(entry, {
    ...entry, ...patch, requestId, userId, chatId: entry.chatId, startedAt: entry.startedAt,
  }) : entry
));

export const removePendingPromptRequest = (userId: string, requestId: string) =>
  updateAccount(userId, (entries) => entries.filter((entry) => entry.requestId !== requestId));

export const clearPendingPromptRequestsForUser = (userId: string) => serialized(async () => {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const legacy = JSON.parse(raw);
      if (!Array.isArray(legacy)) throw new Error('Invalid legacy retry queue.');
      const remaining = legacy.filter((record) => record?.userId?.trim() !== userId);
      if (!remaining.length) await AsyncStorage.removeItem(STORAGE_KEY);
      else if (remaining.length !== legacy.length) await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
    }
  } finally {
    await forgetSnapshot(userId);
  }
});
