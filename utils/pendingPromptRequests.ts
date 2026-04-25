import AsyncStorage from '@react-native-async-storage/async-storage';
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

export async function loadPendingPromptRequests(): Promise<PendingPromptRequest[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return sortPendingPromptRequests(
      parsed
        .map((entry) => normalizePendingPromptRequest(entry))
        .filter((entry): entry is PendingPromptRequest => Boolean(entry))
    );
  } catch {
    return [];
  }
}

export async function savePendingPromptRequests(
  requests: PendingPromptRequest[]
): Promise<void> {
  await AsyncStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(sortPendingPromptRequests(requests))
  );
}

export async function upsertPendingPromptRequest(
  incoming: Omit<PendingPromptRequest, 'updatedAt'> & { updatedAt?: number }
): Promise<PendingPromptRequest[]> {
  const current = await loadPendingPromptRequests();
  const next = current.filter((request) => request.requestId !== incoming.requestId);
  next.push(mergePendingPromptRequest(undefined, incoming));
  await savePendingPromptRequests(next);
  return sortPendingPromptRequests(next);
}

export async function patchPendingPromptRequest(
  requestId: string,
  patch: Partial<PendingPromptRequest>
): Promise<PendingPromptRequest[]> {
  const normalizedRequestId = String(requestId || '').trim();
  if (!normalizedRequestId) {
    return loadPendingPromptRequests();
  }

  const current = await loadPendingPromptRequests();
  const next = current.map((request) =>
    request.requestId === normalizedRequestId
      ? mergePendingPromptRequest(request, {
          ...request,
          ...patch,
          requestId: request.requestId,
          userId: request.userId,
          chatId: request.chatId,
          startedAt: request.startedAt,
        })
      : request
  );
  await savePendingPromptRequests(next);
  return sortPendingPromptRequests(next);
}

export async function removePendingPromptRequest(
  requestId: string
): Promise<PendingPromptRequest[]> {
  const normalizedRequestId = String(requestId || '').trim();
  const current = await loadPendingPromptRequests();
  const next = current.filter((request) => request.requestId !== normalizedRequestId);
  await savePendingPromptRequests(next);
  return sortPendingPromptRequests(next);
}

export async function clearPendingPromptRequestsForUser(
  userId: string
): Promise<PendingPromptRequest[]> {
  const normalizedUserId = String(userId || '').trim();
  const current = await loadPendingPromptRequests();
  const next = current.filter((request) => request.userId !== normalizedUserId);
  await savePendingPromptRequests(next);
  return sortPendingPromptRequests(next);
}
