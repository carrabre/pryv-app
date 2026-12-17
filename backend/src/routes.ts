import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import { z } from 'zod';
import { requireRequestId } from './ids.js';
import {
  appendMessage,
  createJob,
  getChat,
  getJob,
  getJobByRequestId,
  listChats,
  upsertPushToken,
} from './state.js';
import { getJobEmitter, isValidResultEncryption, runJob } from './jobs.js';
import { setNdjsonHeaders, writeNdjson } from './ndjson.js';
import {
  getSupportedModel,
  getSupportedReasoningEfforts,
  normalizeSupportedModelSelection,
  SUPPORTED_MODEL_IDS,
  SUPPORTED_MODELS,
  SUPPORTED_MODELS_LAST_UPDATED,
} from './models.js';
import type { PromptPrivacyMode } from './types.js';

const PROMPT_PRIVACY_MODE_LEGACY: PromptPrivacyMode = 'legacy_plaintext';
const PROMPT_PRIVACY_MODE_CONFIDENTIAL_COMPUTE: PromptPrivacyMode = 'confidential_compute';
const PROMPT_PRIVACY_MODE_E2EE_PRIVATE_ARCHIVE: PromptPrivacyMode = 'e2ee_private_archive';

function normalizePromptPrivacyMode(value: unknown): PromptPrivacyMode | undefined {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }
  if (normalized === 'legacy' || normalized === 'plaintext' || normalized === 'legacy_plaintext') {
    return PROMPT_PRIVACY_MODE_LEGACY;
  }
  if (
    normalized === 'confidential' ||
    normalized === 'confidential_compute' ||
    normalized === 'tee' ||
    normalized === 'tee_assisted'
  ) {
    return PROMPT_PRIVACY_MODE_CONFIDENTIAL_COMPUTE;
  }
  if (
    normalized === 'e2ee' ||
    normalized === 'strict_e2ee' ||
    normalized === 'private_archive' ||
    normalized === 'e2ee_private_archive'
  ) {
    return PROMPT_PRIVACY_MODE_E2EE_PRIVATE_ARCHIVE;
  }
  return undefined;
}

const PromptRequestSchema = z.object({
  userId: z.string().min(10),
  chatId: z.string().min(1),
  message: z
    .object({
      id: z.string().optional(),
      content: z.string().optional(),
      role: z.string().optional(),
      createdAt: z.number().optional(),
    })
    .passthrough()
    .optional(),
})
.passthrough();

const PushTokenSchema = z.object({
  userId: z.string().min(10),
  expoPushToken: z.string().min(8),
});

const SAFE_RESOURCE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_ENTRIES = 2_000;

function isSafeResourceId(value: string): boolean {
  return SAFE_RESOURCE_ID_RE.test(value);
}

function resolveRateLimitMax(): number {
  const raw = Number.parseInt(process.env.BACKEND_RATE_LIMIT_MAX || '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 120;
}

export function buildRouter() {
  const router = express.Router();
  const rateLimits = new Map<string, { count: number; resetAt: number }>();

  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const enforceRateLimit = (req: Request, res: Response, next: NextFunction) => {
    const limit = resolveRateLimitMax();
    const now = Date.now();
    const ip =
      String(req.ip || req.socket?.remoteAddress || 'unknown')
        .trim()
        .slice(0, 128) || 'unknown';
    const existing = rateLimits.get(ip);
    if (!existing || existing.resetAt <= now) {
      rateLimits.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      if (rateLimits.size > RATE_LIMIT_MAX_ENTRIES) {
        for (const [k, v] of rateLimits) {
          if (v.resetAt <= now || rateLimits.size > RATE_LIMIT_MAX_ENTRIES) {
            rateLimits.delete(k);
          }
          if (rateLimits.size <= RATE_LIMIT_MAX_ENTRIES) break;
        }
      }
      next();
      return;
    }
    if (existing.count >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: 'rate_limit_exceeded' });
      return;
    }
    existing.count += 1;
    next();
  };

  router.use(['/prompt', '/chat', '/chat-history', '/user/push-token'], enforceRateLimit);
  const serializeJob = (job: {
    id: string;
    requestId: string;
    userId: string;
    chatId: string;
    status: string;
    assistantMessageId: string;
	    output: string;
	    encryptedChatV2?: boolean;
	    privacyMode?: PromptPrivacyMode;
	    encryptedResult?: any;
	    piiParameters?: Record<string, string>;
	    createdAt: number;
    updatedAt: number;
    error?: string;
  }) => ({
    jobId: job.id,
    requestId: job.requestId,
    userId: job.userId,
    chatId: job.chatId,
    status: job.status,
    assistantMessageId: job.assistantMessageId,
	    output: job.output,
	    outputLength: job.output.length,
	    encryptedChatV2: Boolean(job.encryptedChatV2),
	    privacyMode: job.privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
	    encryptedResult: job.encryptedResult,
	    piiParameters: job.piiParameters ?? {},
	    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    error: job.error,
  });

  router.get('/health', (_req: any, res: any) => {
    res.json({ ok: true });
  });

  router.get('/v1/models', (_req: any, res: any) => {
    res.json({
      lastUpdated: SUPPORTED_MODELS_LAST_UPDATED,
      data: SUPPORTED_MODELS,
    });
  });

  router.get('/chat-history', async (req: any, res: any) => {
    const requestId = requireRequestId(req.headers as any);
    const userId = String(req.query.userId ?? '').trim();
    if (!userId) {
      res.status(400).json({ error: 'userId is required' });
      return;
    }
    const chats = await listChats(userId);
    res.json(chats);
  });

  router.get('/chat', async (req: any, res: any) => {
    const requestId = requireRequestId(req.headers as any);
    const userId = String(req.query.userId ?? '').trim();
    const chatId = String(req.query.chatId ?? '').trim();
    if (!userId || !chatId) {
      res.status(400).json({ error: 'userId and chatId are required' });
      return;
    }
    const chat = await getChat(userId, chatId);
    if (!chat) {
      res.status(404).json({ error: 'chat not found' });
      return;
    }
    res.json({
      messages: chat.messages,
      piiParameters: chat.piiParameters ?? {},
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
    });
  });

  /**
   * Option A (recommended): `/prompt` streams as a transport, but the job continues even if the client disconnects.
   * This preserves your current mobile client behavior while making backgrounding safe.
   */
  router.post('/prompt', async (req: Request, res: Response) => {
    const requestId = requireRequestId(req.headers as any);
    const parse = PromptRequestSchema.safeParse(req.body);
    if (!parse.success) {
      res.status(400).json({ code: 'invalid_request', cause: 'Invalid prompt payload' });
      return;
    }

    const payload = parse.data;
    const userId = payload.userId;
    const chatId = payload.chatId;
    const userMessageId = payload.message?.id || undefined;
    const createdAt = payload.message?.createdAt || Date.now();
	    const promptText = String(payload.message?.content ?? '').trim();
	    const encryptedChatV2 = Boolean((payload as any).encryptedChatV2);
	    const privacyMode =
	      normalizePromptPrivacyMode((payload as any).privacyMode) ??
	      normalizePromptPrivacyMode((payload as any).privacy_mode);
    const requestedModelId = String((payload as any)?.modelId ?? '').trim();
    const rawReasoning = (payload as any)?.reasoning;
    const rawReasoningEffort =
      (payload as any)?.reasoning_effort ?? (payload as any)?.reasoningEffort;
    const requestedReasoning =
      rawReasoning !== undefined
        ? rawReasoning
        : rawReasoningEffort !== undefined
          ? typeof rawReasoningEffort === 'string'
            ? { effort: rawReasoningEffort }
            : rawReasoningEffort
          : undefined;

    const normalizedSelection = normalizeSupportedModelSelection(
      requestedModelId,
      requestedReasoning
    );

    if (!requestedModelId || !normalizedSelection.modelId) {
      res.status(400).json({
        code: 'unsupported_model',
        cause: 'Model is not supported',
        supportedModelIds: SUPPORTED_MODEL_IDS,
      });
      return;
    }

    if (normalizedSelection.invalidReasoning) {
      res.status(400).json({
        code: 'invalid_reasoning',
        cause: 'Invalid reasoning.effort',
        modelId: normalizedSelection.modelId,
        supportedEfforts: getSupportedReasoningEfforts(normalizedSelection.modelId),
      });
      return;
    }

    const supportedModel = getSupportedModel(normalizedSelection.modelId)!;
    const requestedTools = Array.isArray((payload as any)?.tools)
      ? (payload as any).tools
      : [];
    const requestedWebSearch = requestedTools.some(
      (tool: any) =>
        tool === 'web_search' ||
        (typeof tool === 'object' && tool !== null && String(tool.type || '').trim() === 'web_search')
    );

    if (requestedWebSearch && !supportedModel.supportsWebSearch) {
      res.status(400).json({
        code: 'unsupported_tool_for_model',
        cause: 'web_search is not supported for this model',
        modelId: supportedModel.id,
      });
      return;
    }

    if (privacyMode === PROMPT_PRIVACY_MODE_E2EE_PRIVATE_ARCHIVE) {
      res.status(409).json({
        code: 'E2EE_PROMPT_UNSUPPORTED',
        cause: 'Strict E2EE private archive mode does not support server-side prompt processing.',
      });
      return;
    }

    if (encryptedChatV2 && !privacyMode) {
      res.status(400).json({
        code: 'PROMPT_PRIVACY_MODE_REQUIRED',
        cause:
          'Encrypted chat prompt requests must explicitly declare confidential_compute or e2ee_private_archive.',
      });
      return;
    }

    if (encryptedChatV2 && privacyMode !== PROMPT_PRIVACY_MODE_CONFIDENTIAL_COMPUTE) {
      res.status(400).json({
        code: 'invalid_prompt_privacy_mode',
        cause: 'Encrypted chat AI prompt requests must use confidential_compute mode.',
      });
      return;
    }

    const prefer = String(req.headers['prefer'] || '').toLowerCase();
    const noStream = String((req.query as any)?.noStream || '') === '1' || prefer.includes('respond-async');
    if (payload.resultEncryption != null && !isValidResultEncryption(payload.resultEncryption)) {
      res.status(400).json({ code: 'INVALID_RESULT_ENCRYPTION', cause: 'Invalid result encryption parameters.' });
      return;
    }
    if (payload.resultEncryption != null && !encryptedChatV2) {
      res.status(400).json({ code: 'RESULT_ENCRYPTION_REQUIRES_ENCRYPTED_CHAT_V2', cause: 'Result encryption requires encrypted chat v2.' });
      return;
    }
    if (noStream && encryptedChatV2 && payload.resultEncryption == null) {
      res.status(400).json({ code: 'RESULT_ENCRYPTION_REQUIRED_FOR_ASYNC', cause: 'Encrypted async prompts require resultEncryption.' });
      return;
    }

    (payload as any).modelId = supportedModel.id;
    if (normalizedSelection.reasoning) {
      (payload as any).reasoning = normalizedSelection.reasoning;
    } else {
      delete (payload as any).reasoning;
    }
    (payload as any).provider = supportedModel.provider;
    (payload as any).privacyMode = privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY;

	    const existingJob = await getJobByRequestId(userId, requestId);
	    if (existingJob && existingJob.chatId === chatId) {
	      res.status(202).json({
	        accepted: true,
	        duplicate: true,
	        requestId,
	        jobId: existingJob.id,
	        chatId,
	        assistantMessageId: existingJob.assistantMessageId,
	        encryptedChatV2: Boolean(existingJob.encryptedChatV2),
	        privacyMode: existingJob.privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
	        piiParameters: existingJob.piiParameters ?? {},
	        encryptedResult: existingJob.encryptedResult,
	      });
	      return;
	    }

	    // Persist the user message immediately so it exists even if the stream dies.
	    if (userMessageId) {
	      if (!encryptedChatV2) {
	        await appendMessage(userId, chatId, {
	          id: userMessageId,
	          role: 'user',
	          content: promptText,
	          createdAt,
	        });
	      }
	    }

	    const job = await createJob({
	      requestId,
	      userId,
	      chatId,
	      encryptedChatV2,
	      privacyMode: privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
	      piiParameters: encryptedChatV2 ? {} : (payload as any).chatPiiParameters ?? {},
	    });

    // Start the “worker” asynchronously; disconnect must not cancel this.
    void runJob(job, payload);

    // Optional async mode: do not hold an HTTP stream open (use polling/stream endpoint instead).
    if (noStream) {
      res.status(202).json({
        accepted: true,
        requestId,
        jobId: job.id,
        chatId,
	        assistantMessageId: job.assistantMessageId,
	        userMessageId,
	        encryptedChatV2,
	        privacyMode: privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
	        piiParameters: encryptedChatV2 ? {} : (payload as any).chatPiiParameters ?? {},
	      });
      return;
    }

    // Stream from job events while connected.
    setNdjsonHeaders(res);
    writeNdjson(res, {
      jobId: job.id,
      assistantMessageId: job.assistantMessageId,
      accepted: true,
      privacyMode: privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
    });

    const emitter = getJobEmitter(job.id);

    const onToken = (token: string) => {
      writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
    };
    const cleanup = () => {
      emitter.off('token', onToken);
      emitter.off('completed', onCompleted);
      emitter.off('failed', onFailed);
    };
    const onCompleted = async () => {
      cleanup();
      const latest = await getJob(job.id);
	      writeNdjson(res, {
	        complete: true,
	        assistantMessageId: job.assistantMessageId,
	        privacyMode: privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
	        ...(latest?.encryptedResult
	          ? { encryptedResult: latest.encryptedResult }
	          : {
	              assistantMessage: {
	                id: job.assistantMessageId,
	                content: latest?.output ?? '',
	                createdAt: Date.now(),
	              },
	            }),
	      });
      res.end();
    };
    const onFailed = async () => {
      cleanup();
      const latest = await getJob(job.id);
      writeNdjson(res, { error: latest?.error || 'job_failed', assistantMessageId: job.assistantMessageId });
      res.end();
    };

    emitter.on('token', onToken);
    emitter.once('completed', onCompleted);
    emitter.once('failed', onFailed);

    req.on('close', () => {
      // Critical: client disconnect must not cancel job execution.
      cleanup();
    });
  });

  router.get('/prompt/jobs/:jobId', async (req: any, res: any) => {
    const jobId = String(req.params.jobId || '').trim();
    const userId = String(req.query.userId ?? '').trim();
    if (!isSafeResourceId(jobId) || !userId || userId.length > 256) {
      res.status(400).json({ error: 'valid jobId and userId are required' });
      return;
    }
    const job = await getJob(jobId);
    if (!job || job.userId !== userId) {
      res.status(404).json({ error: 'job not found' });
      return;
    }

    res.json(serializeJob(job));
  });

  router.get('/prompt/requests/:requestId', async (req: any, res: any) => {
    const requestId = requireRequestId(req.headers as any);
    const trackedRequestId = String(req.params.requestId || '').trim();
    const userId = String(req.query.userId ?? '').trim();

    if (!isSafeResourceId(trackedRequestId) || !userId || userId.length > 256) {
      res.status(400).json({ error: 'valid requestId and userId are required' });
      return;
    }

    const job = await getJobByRequestId(userId, trackedRequestId);
    if (!job) {
      res.status(404).json({ error: 'job not found' });
      return;
    }

    res.json(serializeJob(job));
  });

  router.get('/prompt/jobs/:jobId/stream', async (req: any, res: any) => {
    const jobId = String(req.params.jobId || '').trim();
    const userId = String(req.query.userId ?? '').trim();
    if (!isSafeResourceId(jobId) || !userId || userId.length > 256) {
      res.status(400).json({ error: 'valid jobId and userId are required' });
      return;
    }
	    const job = await getJob(jobId);
	    if (!job || job.userId !== userId) {
	      res.status(404).json({ error: 'job not found' });
	      return;
	    }

    setNdjsonHeaders(res);

    // Send the current buffered output first (helps resume).
	    if (job.output && !job.encryptedChatV2) {
	      writeNdjson(res, { w: [job.output], assistantMessageId: job.assistantMessageId });
	    }

    if (job.status === 'completed') {
	      writeNdjson(res, {
	        complete: true,
	        assistantMessageId: job.assistantMessageId,
	        privacyMode: job.privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
	        ...(job.encryptedResult
	          ? { encryptedResult: job.encryptedResult }
	          : {
	              assistantMessage: {
	                id: job.assistantMessageId,
	                content: job.output,
	                createdAt: job.updatedAt,
	              },
	            }),
	      });
      res.end();
      return;
    }

    const emitter = getJobEmitter(jobId);
    const onToken = (token: string) => {
      writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
    };
    const cleanup = () => {
      emitter.off('token', onToken);
      emitter.off('completed', onCompleted);
      emitter.off('failed', onFailed);
    };
    const onCompleted = async () => {
      cleanup();
      const latest = await getJob(jobId);
	      writeNdjson(res, {
	        complete: true,
	        assistantMessageId: job.assistantMessageId,
	        privacyMode: latest?.privacyMode ?? PROMPT_PRIVACY_MODE_LEGACY,
	        ...(latest?.encryptedResult
	          ? { encryptedResult: latest.encryptedResult }
	          : {
	              assistantMessage: {
	                id: job.assistantMessageId,
	                content: latest?.output ?? '',
	                createdAt: Date.now(),
	              },
	            }),
	      });
      res.end();
    };
    const onFailed = async () => {
      cleanup();
      const latest = await getJob(jobId);
      writeNdjson(res, { error: latest?.error || 'job_failed', assistantMessageId: job.assistantMessageId });
      res.end();
    };

    emitter.on('token', onToken);
    emitter.once('completed', onCompleted);
    emitter.once('failed', onFailed);

    req.on('close', () => {
      cleanup();
    });
  });

  router.post('/user/push-token', async (req: any, res: any) => {
    const parse = PushTokenSchema.safeParse(req.body);
    if (!parse.success) {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }
    const { userId, expoPushToken } = parse.data;
    await upsertPushToken(userId, expoPushToken);
    res.json({ ok: true });
  });

  // Stubs so the mobile app can still run even if PII endpoints aren't implemented in this reference server.
  router.post('/pii/preview', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));
  router.post('/pii/approve', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));

  return router;
}
