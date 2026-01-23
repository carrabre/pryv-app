import { EventEmitter } from 'node:events';
import type { JobRecord } from './types.js';
import { appendMessage, getPushTokens, updateJob } from './state.js';
import { log } from './log.js';
import { sendExpoPush } from './push.js';

export interface JobEvents {
  token: (token: string) => void;
  completed: (job: JobRecord) => void;
  failed: (job: JobRecord) => void;
}

// Per-job emitters so streams can attach/detach without affecting job execution.
const emitters = new Map<string, EventEmitter>();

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

/**
 * Reference “worker”: generates an assistant response over time and persists it.
 * Replace this with a real queue/worker (BullMQ/Temporal/etc.) in production.
 */
export async function runJob(job: JobRecord, payload: any) {
  const { id: jobId, requestId, userId, chatId, assistantMessageId } = job;
  const jobStartedAt = Date.now();

  log('info', 'job.started', { requestId, jobId, userId, chatId });
  await updateJob(jobId, { status: 'running' });

  try {
    const promptText = String(payload?.message?.content ?? payload?.message ?? '').trim();
    const provider = String(payload?.provider ?? '').trim();
    const modelId = String(payload?.modelId ?? '').trim();
    const tools = Array.isArray(payload?.tools) ? payload.tools : [];

    // Simulate latency-heavy work (e.g., web search) without depending on external APIs.
    const hasWebSearch = tools.includes('web_search');
    if (hasWebSearch) {
      log('info', 'job.web_search_simulated', { requestId, jobId, userId, chatId });
      await sleep(1200);
    }

    const baseAnswer =
      `Response (mock)\\n` +
      `- provider: ${provider || 'unknown'}\\n` +
      `- modelId: ${modelId || 'unknown'}\\n` +
      `\\n` +
      `You said: ${promptText || '[empty]'}\\n`;

    // Tokenize by “words” to resemble typical streaming.
    const tokens = baseAnswer.split(/(\s+)/).filter((t) => t.length > 0);

    const TOKEN_GAP_LOG_MS = 500;
    let output = '';
    let lastTokenAt = 0;
    let tokenCount = 0;
    let loggedFirstToken = false;
    for (const token of tokens) {
      output += token;
      await updateJob(jobId, { output });
      const now = Date.now();
      if (!loggedFirstToken) {
        loggedFirstToken = true;
        log('info', 'job.first_token', {
          requestId,
          jobId,
          userId,
          chatId,
          extra: { msSinceStart: now - jobStartedAt },
        });
      }
      if (lastTokenAt) {
        const gapMs = now - lastTokenAt;
        if (gapMs > TOKEN_GAP_LOG_MS) {
          log('warn', 'job.token_gap', {
            requestId,
            jobId,
            userId,
            chatId,
            extra: { gapMs, tokenCount, outputLength: output.length },
          });
        }
      }
      lastTokenAt = now;
      tokenCount += 1;
      emit(jobId, 'token', token);
      await sleep(35);
    }

    await updateJob(jobId, { status: 'completed', output });
    const finalJob = (await updateJob(jobId, {}))!;

    // Persist assistant message to chat storage (critical for mobile resume reconcile).
    await appendMessage(userId, chatId, {
      id: assistantMessageId,
      role: 'assistant',
      content: output,
      createdAt: Date.now(),
    });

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
    } else {
      log('info', 'push.skipped_no_tokens', { requestId, jobId, userId, chatId });
    }

    emit(jobId, 'completed', finalJob);
    log('info', 'job.completed', { requestId, jobId, userId, chatId, extra: { bytes: output.length } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failed = (await updateJob(jobId, { status: 'failed', error: message }))!;
    emit(jobId, 'failed', failed);
    log('error', 'job.failed', { requestId, jobId, userId, chatId, extra: { error: message } });
  }
}

