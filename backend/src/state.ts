import { generateId } from './ids.js';
import type { ChatMessage, ChatRecord, JobRecord, StateFile, UserRecord } from './types.js';

const MAX_IN_MEMORY_JOBS = 5000;

let memState: StateFile | null = null;
const requestIndex = new Map<string, string>();

function nullProtoRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function requestIndexKey(userId: string, requestId: string): string {
  return `${userId}\0${requestId}`;
}

export async function getState(): Promise<StateFile> {
  if (memState) return memState;
  // In-memory only: no filesystem persistence.
  memState = { users: nullProtoRecord<UserRecord>(), jobs: nullProtoRecord<JobRecord>() };
  return memState;
}

export async function getOrCreateUser(userId: string): Promise<UserRecord> {
  const state = await getState();
  const existing = Object.hasOwn(state.users, userId) ? state.users[userId] : undefined;
  if (existing) return existing;
  const next: UserRecord = { id: userId, pushTokens: [], chats: nullProtoRecord<ChatRecord>() };
  state.users[userId] = next;
  return next;
}

export async function getOrCreateChat(userId: string, chatId: string, title = 'New chat') {
  const user = await getOrCreateUser(userId);
  const existing = Object.hasOwn(user.chats, chatId) ? user.chats[chatId] : undefined;
  if (existing) return existing;
  const now = Date.now();
  const chat: ChatRecord = {
    id: chatId,
    title,
    createdAt: now,
    updatedAt: now,
    messages: [],
    piiParameters: nullProtoRecord<string>(),
  };
  user.chats[chatId] = chat;
  return chat;
}

export async function appendMessage(userId: string, chatId: string, message: ChatMessage) {
  const chat = await getOrCreateChat(userId, chatId);
  const existingIndex = chat.messages.findIndex((entry) => entry.id === message.id);
  if (existingIndex >= 0) {
    chat.messages[existingIndex] = { ...chat.messages[existingIndex], ...message };
  } else {
    chat.messages.push(message);
  }
  chat.updatedAt = message.createdAt;
  return chat;
}

export async function listChats(userId: string) {
  const user = await getOrCreateUser(userId);
  const chats = Object.values(user.chats);
  return chats
    .map((c) => ({
      id: c.id,
      title: c.title,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }))
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
}

export async function getChat(userId: string, chatId: string) {
  const user = await getOrCreateUser(userId);
  return Object.hasOwn(user.chats, chatId) ? user.chats[chatId] : null;
}

export async function upsertPushToken(userId: string, expoPushToken: string) {
  const user = await getOrCreateUser(userId);
  const token = expoPushToken.trim();
  if (!token) return user;
  if (!user.pushTokens.includes(token)) {
    user.pushTokens.push(token);
  }
  return user;
}

export async function getPushTokens(userId: string): Promise<string[]> {
  const user = await getOrCreateUser(userId);
  return user.pushTokens;
}

export async function createJob(params: {
  requestId: string;
  userId: string;
  chatId: string;
  encryptedChatV2?: boolean;
  privacyMode?: JobRecord['privacyMode'];
  piiParameters?: Record<string, string>;
}): Promise<JobRecord> {
  const state = await getState();
  const now = Date.now();
  const id = generateId('job');
  const assistantMessageId = generateId('msg');
  const job: JobRecord = {
    id,
    requestId: params.requestId,
    userId: params.userId,
    chatId: params.chatId,
    status: 'queued',
    createdAt: now,
    updatedAt: now,
    assistantMessageId,
    output: '',
    encryptedChatV2: params.encryptedChatV2,
    privacyMode: params.privacyMode,
    piiParameters: params.piiParameters,
  };
  state.jobs[id] = job;
  const normalizedUserId = params.userId.trim();
  const normalizedRequestId = params.requestId.trim();
  if (normalizedUserId && normalizedRequestId) {
    requestIndex.set(requestIndexKey(normalizedUserId, normalizedRequestId), id);
  }
  const jobIds = Object.keys(state.jobs);
  if (jobIds.length > MAX_IN_MEMORY_JOBS) {
    const excess = jobIds.length - MAX_IN_MEMORY_JOBS;
    const evictable = jobIds
      .map((jobKey) => state.jobs[jobKey])
      .filter((entry) => entry.status === 'completed' || entry.status === 'failed')
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, excess);
    for (const old of evictable) {
      delete state.jobs[old.id];
      const key = requestIndexKey(old.userId.trim(), old.requestId.trim());
      if (requestIndex.get(key) === old.id) {
        requestIndex.delete(key);
      }
    }
  }
  return job;
}

export async function getJob(jobId: string): Promise<JobRecord | null> {
  const state = await getState();
  return Object.hasOwn(state.jobs, jobId) ? state.jobs[jobId] : null;
}

export async function getJobByRequestId(
  userId: string,
  requestId: string
): Promise<JobRecord | null> {
  const state = await getState();
  const normalizedUserId = userId.trim();
  const normalizedRequestId = requestId.trim();
  if (!normalizedUserId || !normalizedRequestId) {
    return null;
  }

  const indexedJobId = requestIndex.get(requestIndexKey(normalizedUserId, normalizedRequestId));
  if (indexedJobId && Object.hasOwn(state.jobs, indexedJobId)) {
    const indexedJob = state.jobs[indexedJobId];
    if (
      indexedJob.userId.trim() === normalizedUserId &&
      indexedJob.requestId.trim() === normalizedRequestId
    ) {
      return indexedJob;
    }
  }

  const matches = Object.values(state.jobs)
    .filter(
      (job) =>
        job.userId === normalizedUserId &&
        job.requestId === normalizedRequestId
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (matches[0]) {
    requestIndex.set(requestIndexKey(normalizedUserId, normalizedRequestId), matches[0].id);
  }
  return matches[0] ?? null;
}

export async function updateJob(jobId: string, patch: Partial<JobRecord>): Promise<JobRecord | null> {
  const state = await getState();
  const existing = Object.hasOwn(state.jobs, jobId) ? state.jobs[jobId] : undefined;
  if (!existing) return null;
  const next: JobRecord = {
    ...existing,
    ...patch,
    updatedAt: Date.now(),
  };
  state.jobs[jobId] = next;
  return next;
}
