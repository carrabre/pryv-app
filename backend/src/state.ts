import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateId } from './ids.js';
import type { ChatMessage, ChatRecord, JobRecord, StateFile, UserRecord } from './types.js';
import { log } from './log.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dataDir = path.resolve(__dirname, '..', 'data');
const statePath = path.resolve(dataDir, 'state.json');

const defaultState: StateFile = { users: {}, jobs: {} };

let memState: StateFile | null = null;
let flushScheduled = false;

async function ensureDataDir() {
  await fs.mkdir(dataDir, { recursive: true });
}

async function loadFromDisk(): Promise<StateFile> {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(statePath, 'utf8');
    const parsed = JSON.parse(raw) as StateFile;
    return {
      users: parsed?.users ?? {},
      jobs: parsed?.jobs ?? {},
    };
  } catch {
    return { ...defaultState };
  }
}

async function flushToDisk(state: StateFile) {
  await ensureDataDir();
  await fs.writeFile(statePath, JSON.stringify(state, null, 2), 'utf8');
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  setTimeout(async () => {
    flushScheduled = false;
    if (!memState) return;
    try {
      await flushToDisk(memState);
    } catch (err) {
      log('error', 'state.flush_failed', { extra: { error: String(err) } });
    }
  }, 250);
}

export async function getState(): Promise<StateFile> {
  if (memState) return memState;
  memState = await loadFromDisk();
  return memState;
}

export async function getOrCreateUser(userId: string): Promise<UserRecord> {
  const state = await getState();
  const existing = state.users[userId];
  if (existing) return existing;
  const next: UserRecord = { id: userId, pushTokens: [], chats: {} };
  state.users[userId] = next;
  scheduleFlush();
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
  scheduleFlush();
  return chat;
}

export async function appendMessage(userId: string, chatId: string, message: ChatMessage) {
  const chat = await getOrCreateChat(userId, chatId);
  chat.messages.push(message);
  chat.updatedAt = message.createdAt;
  scheduleFlush();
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
    scheduleFlush();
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
  };
  state.jobs[id] = job;
  scheduleFlush();
  return job;
}

export async function getJob(jobId: string): Promise<JobRecord | null> {
  const state = await getState();
  return state.jobs[jobId] ?? null;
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
  scheduleFlush();
  return next;
}


