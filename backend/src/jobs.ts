import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import type { JobRecord } from './types.js';
import { appendMessage, getPushTokens, updateJob } from './state.js';
import { sendExpoPush } from './push.js';

export interface JobEvents {
  token: (token: string) => void;
  completed: (job: JobRecord) => void;
  failed: (job: JobRecord) => void;
}

// Per-job emitters so streams can attach/detach without affecting job execution.
const emitters = new Map<string, EventEmitter>();
const EMITTER_RETENTION_MS = 30_000;

function scheduleEmitterCleanup(jobId: string) {
  const timer = setTimeout(() => {
    emitters.delete(jobId);
  }, EMITTER_RETENTION_MS);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

export function getJobEmitter(jobId: string): EventEmitter {
  const existing = emitters.get(jobId);
  if (existing) return existing;
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);
  emitters.set(jobId, emitter);
  return emitter;
}

function emit(jobId: string, event: keyof JobEvents, ...args: any[]) {
  const emitter = getJobEmitter(jobId);
  emitter.emit(event, ...args);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PROMPT_RESULT_AAD_PREFIX = 'pryv/prompt-result/v1';

export function isValidResultEncryption(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const spec = value as { version?: unknown; algorithm?: unknown; key?: unknown };
  if (spec.version !== 1 || spec.algorithm !== 'xchacha20poly1305' || typeof spec.key !== 'string') return false;
  const key = Buffer.from(spec.key, 'base64url');
  return key.length === 32 && key.toString('base64url') === spec.key;
}

function encryptPromptResult(payload: unknown, resultEncryption: any, requestId: string, jobId: string) {
  if (!resultEncryption) return undefined;
  if (!isValidResultEncryption(resultEncryption)) throw new Error('Invalid result encryption parameters.');
  const key = Buffer.from(resultEncryption.key, 'base64url');
  const nonce = randomBytes(24);
  const aad = Buffer.from(`${PROMPT_RESULT_AAD_PREFIX}|requestId=${requestId}|jobId=${jobId}`, 'utf8');
  const cipher = xchacha20poly1305(new Uint8Array(key), new Uint8Array(nonce), new Uint8Array(aad));
  const ciphertext = cipher.encrypt(Buffer.from(JSON.stringify(payload), 'utf8'));
  return {
    version: 1 as const,
    algorithm: 'xchacha20poly1305' as const,
    nonce: nonce.toString('base64url'),
    ciphertext: Buffer.from(ciphertext).toString('base64url'),
    aad: aad.toString('base64url'),
  };
}

/**
 * Reference “worker”: generates an assistant response over time and persists it.
 * Replace this with a real queue/worker (BullMQ/Temporal/etc.) in production.
 */
export async function runJob(job: JobRecord, payload: any) {
  const { id: jobId, requestId, userId, chatId, assistantMessageId } = job;

  await updateJob(jobId, { status: 'running' });

  try {
    const promptText = String(payload?.message?.content ?? payload?.message ?? '').trim();
    const provider = String(payload?.provider ?? '').trim();
    const modelId = String(payload?.modelId ?? '').trim();
    const reasoningEffort = String(payload?.reasoning?.effort ?? '').trim();
    const tools = Array.isArray(payload?.tools) ? payload.tools : [];

    // Simulate latency-heavy work (e.g., web search) without depending on external APIs.
    const hasWebSearch = tools.includes('web_search');
    if (hasWebSearch) {
      await sleep(1200);
    }

    const baseAnswer =
      `Response (mock)\\n` +
      `- provider: ${provider || 'unknown'}\\n` +
      `- modelId: ${modelId || 'unknown'}\\n` +
      `${reasoningEffort ? `- reasoning.effort: ${reasoningEffort}\\n` : ''}` +
      `\\n` +
      `You said: ${promptText || '[empty]'}\\n`;

    // Tokenize by “words” to resemble typical streaming.
    const tokens = baseAnswer.split(/(\s+)/).filter((t) => t.length > 0);

    let output = '';
    for (const token of tokens) {
      output += token;
      if (!payload?.encryptedChatV2) {
        await updateJob(jobId, { output });
      }
      emit(jobId, 'token', token);
      await sleep(35);
    }

    const assistantMessage = {
      id: assistantMessageId,
      role: 'assistant' as const,
      content: output,
      createdAt: Date.now(),
    };
    const encryptedResult = payload?.encryptedChatV2
      ? encryptPromptResult(
          {
            assistantMessage,
            piiParameters: payload?.chatPiiParameters ?? {},
          },
          payload?.resultEncryption,
          requestId,
          jobId
        )
      : undefined;
    await updateJob(jobId, {
      status: 'completed',
      output: payload?.encryptedChatV2 ? '' : output,
      encryptedChatV2: Boolean(payload?.encryptedChatV2),
      privacyMode: payload?.privacyMode,
      encryptedResult,
      piiParameters: payload?.encryptedChatV2 ? {} : payload?.chatPiiParameters ?? {},
    });
    const finalJob = (await updateJob(jobId, {}))!;

    // Persist assistant message to chat storage (critical for mobile resume reconcile).
    if (!payload?.encryptedChatV2) {
      await appendMessage(userId, chatId, assistantMessage);
    }

    // Push notify on completion (best-effort).
    const tokensForUser = await getPushTokens(userId);
    if (tokensForUser.length > 0) {
      await sendExpoPush(
        tokensForUser.map((to) => ({
          to,
          title: 'Answer ready',
          body: 'Tap to view your response.',
          sound: 'default',
          priority: 'high',
          data: { chatId, jobId, requestId },
        })),
        { requestId, jobId, userId, chatId }
      );
    }

    emit(jobId, 'completed', finalJob);
    scheduleEmitterCleanup(jobId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failed = (await updateJob(jobId, { status: 'failed', error: message }))!;
    emit(jobId, 'failed', failed);
    scheduleEmitterCleanup(jobId);
  }
}
