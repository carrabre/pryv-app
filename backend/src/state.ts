import { generateId } from './ids.js';
import type { ChatMessage, ChatRecord, JobRecord, StateFile, UserRecord } from './types.js';

const defaultState: StateFile = { users: {}, jobs: {} };

let memState: StateFile | null = null;

export async function getState(): Promise<StateFile> {
  if (memState) return memState;
  // In-memory only: no filesystem persistence.
  memState = { users: {}, jobs: {} };
  return memState;
}

export async function getOrCreateUser(userId: string): Promise<UserRecord> {
  const state = await getState();
  const existing = state.users[userId];
  if (existing) return existing;
  const next: UserRecord = { id: userId, pushTokens: [], chats: {} };
  state.users[userId] = next;
  return next;
}

export async function getOrCreateChat(userId: string, chatId: string, title = 'New chat') {
  const user = await getOrCreateUser(userId);
  const existing = user.chats[chatId];
  if (existing) return existing;
  const now = Date.now();
  const chat: ChatRecord = {
    id: chatId,
    title,
    createdAt: now,
    updatedAt: now,
    messages: [],
    piiParameters: {},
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
  return user.chats[chatId] ?? null;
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
  return job;
}

export async function getJob(jobId: string): Promise<JobRecord | null> {
  const state = await getState();
  return state.jobs[jobId] ?? null;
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

  const matches = Object.values(state.jobs)
    .filter(
      (job) =>
        job.userId === normalizedUserId &&
        job.requestId === normalizedRequestId
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return matches[0] ?? null;
}

export async function updateJob(jobId: string, patch: Partial<JobRecord>): Promise<JobRecord | null> {
  const state = await getState();
  const existing = state.jobs[jobId];
  if (!existing) return null;
  const next: JobRecord = {
    ...existing,
    ...patch,
    updatedAt: Date.now(),
  };
  state.jobs[jobId] = next;
  return next;
}
