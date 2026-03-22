import type { Request, Response } from 'express';
import express from 'express';
import { z } from 'zod';
import { requireRequestId } from './ids.js';
import { log } from './log.js';
import {
  appendMessage,
  createJob,
  getChat,
  getJob,
  getJobByRequestId,
  listChats,
  upsertPushToken,
} from './state.js';
import { getJobEmitter, runJob } from './jobs.js';
import { setNdjsonHeaders, writeNdjson } from './ndjson.js';
import {
  getSupportedModel,
  isSupportedModelId,
  SUPPORTED_MODEL_IDS,
  SUPPORTED_MODELS,
  SUPPORTED_MODELS_LAST_UPDATED,
} from './models.js';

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

export function buildRouter() {
  const router = express.Router();
  const serializeJob = (job: {
    id: string;
    requestId: string;
    userId: string;
    chatId: string;
    status: string;
    assistantMessageId: string;
    output: string;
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
    log('info', 'chat_history.fetch', { requestId, userId, route: '/chat-history' });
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
    log('info', 'chat.fetch', { requestId, userId, chatId, route: '/chat' });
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
      log('warn', 'prompt.invalid', {
        requestId,
        route: '/prompt',
        extra: { issues: parse.error.issues },
      });
      res.status(400).json({ code: 'invalid_request', cause: 'Invalid prompt payload' });
      return;
    }

    const payload = parse.data;
    const userId = payload.userId;
    const chatId = payload.chatId;
    const userMessageId = payload.message?.id || undefined;
    const createdAt = payload.message?.createdAt || Date.now();
    const promptText = String(payload.message?.content ?? '').trim();
    const requestedModelId = String((payload as any)?.modelId ?? '').trim();

    if (!requestedModelId || !isSupportedModelId(requestedModelId)) {
      res.status(400).json({
        code: 'unsupported_model',
        cause: 'Model is not supported',
        supportedModelIds: SUPPORTED_MODEL_IDS,
      });
      return;
    }

    const supportedModel = getSupportedModel(requestedModelId)!;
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

    (payload as any).modelId = supportedModel.id;
    (payload as any).provider = supportedModel.provider;

    // Persist the user message immediately so it exists even if the stream dies.
    if (userMessageId) {
      await appendMessage(userId, chatId, {
        id: userMessageId,
        role: 'user',
        content: promptText,
        createdAt,
      });
    }

    const job = await createJob({ requestId, userId, chatId });
    log('info', 'prompt.enqueued', {
      requestId,
      jobId: job.id,
      userId,
      chatId,
      route: '/prompt',
      extra: { userMessageId },
    });

    // Start the “worker” asynchronously; disconnect must not cancel this.
    void runJob(job, payload);

    // Optional async mode: do not hold an HTTP stream open (use polling/stream endpoint instead).
    const prefer = String(req.headers['prefer'] || '').toLowerCase();
    const noStream = String((req.query as any)?.noStream || '') === '1' || prefer.includes('respond-async');
    if (noStream) {
      res.status(202).json({
        accepted: true,
        requestId,
        jobId: job.id,
        chatId,
        assistantMessageId: job.assistantMessageId,
        userMessageId,
      });
      return;
    }

    // Stream from job events while connected.
    setNdjsonHeaders(res);
    writeNdjson(res, { jobId: job.id, assistantMessageId: job.assistantMessageId, accepted: true });

    const emitter = getJobEmitter(job.id);

    const onToken = (token: string) => {
      writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
    };
    const onCompleted = async () => {
      const latest = await getJob(job.id);
      writeNdjson(res, {
        complete: true,
        assistantMessageId: job.assistantMessageId,
        assistantMessage: {
          id: job.assistantMessageId,
          content: latest?.output ?? '',
          createdAt: Date.now(),
        },
      });
      res.end();
    };
    const onFailed = async () => {
      const latest = await getJob(job.id);
      writeNdjson(res, { error: latest?.error || 'job_failed', assistantMessageId: job.assistantMessageId });
      res.end();
    };

    emitter.on('token', onToken);
    emitter.once('completed', onCompleted);
    emitter.once('failed', onFailed);

    const cleanup = () => {
      emitter.off('token', onToken);
      emitter.off('completed', onCompleted);
      emitter.off('failed', onFailed);
    };

    req.on('close', () => {
      // Critical: client disconnect must not cancel job execution.
      cleanup();
      log('warn', 'prompt.stream_disconnected', {
        requestId,
        jobId: job.id,
        userId,
        chatId,
        route: '/prompt',
      });
    });
  });

  router.get('/prompt/jobs/:jobId', async (req: any, res: any) => {
    const requestId = requireRequestId(req.headers as any);
    const jobId = String(req.params.jobId || '').trim();
    const job = await getJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'job not found' });
      return;
    }

    log('info', 'job.fetch', {
      requestId,
      jobId,
      userId: job.userId,
      chatId: job.chatId,
      route: '/prompt/jobs/:jobId',
    });

    res.json(serializeJob(job));
  });

  router.get('/prompt/requests/:requestId', async (req: any, res: any) => {
    const requestId = requireRequestId(req.headers as any);
    const trackedRequestId = String(req.params.requestId || '').trim();
    const userId = String(req.query.userId ?? '').trim();

    if (!trackedRequestId || !userId) {
      res.status(400).json({ error: 'requestId and userId are required' });
      return;
    }

    const job = await getJobByRequestId(userId, trackedRequestId);
    if (!job) {
      res.status(404).json({ error: 'job not found' });
      return;
    }

    log('info', 'job.fetch_by_request', {
      requestId,
      jobId: job.id,
      userId: job.userId,
      chatId: job.chatId,
      route: '/prompt/requests/:requestId',
      extra: { trackedRequestId },
    });

    res.json(serializeJob(job));
  });

  router.get('/prompt/jobs/:jobId/stream', async (req: any, res: any) => {
    const requestId = requireRequestId(req.headers as any);
    const jobId = String(req.params.jobId || '').trim();
    const job = await getJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'job not found' });
      return;
    }
    log('info', 'job.stream_connected', {
      requestId,
      jobId,
      userId: job.userId,
      chatId: job.chatId,
      route: '/prompt/jobs/:jobId/stream',
    });

    setNdjsonHeaders(res);

    // Send the current buffered output first (helps resume).
    if (job.output) {
      writeNdjson(res, { w: [job.output], assistantMessageId: job.assistantMessageId });
    }

    if (job.status === 'completed') {
      writeNdjson(res, {
        complete: true,
        assistantMessageId: job.assistantMessageId,
        assistantMessage: { id: job.assistantMessageId, content: job.output, createdAt: job.updatedAt },
      });
      res.end();
      return;
    }

    const emitter = getJobEmitter(jobId);
    const onToken = (token: string) => {
      writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
    };
    const onCompleted = async () => {
      const latest = await getJob(jobId);
      writeNdjson(res, {
        complete: true,
        assistantMessageId: job.assistantMessageId,
        assistantMessage: {
          id: job.assistantMessageId,
          content: latest?.output ?? '',
          createdAt: Date.now(),
        },
      });
      res.end();
    };
    const onFailed = async () => {
      const latest = await getJob(jobId);
      writeNdjson(res, { error: latest?.error || 'job_failed', assistantMessageId: job.assistantMessageId });
      res.end();
    };

    emitter.on('token', onToken);
    emitter.once('completed', onCompleted);
    emitter.once('failed', onFailed);

    const cleanup = () => {
      emitter.off('token', onToken);
      emitter.off('completed', onCompleted);
      emitter.off('failed', onFailed);
    };

    req.on('close', () => {
      cleanup();
      log('warn', 'job.stream_disconnected', {
        requestId,
        jobId,
        userId: job.userId,
        chatId: job.chatId,
        route: '/prompt/jobs/:jobId/stream',
      });
    });
  });

  router.post('/user/push-token', async (req: any, res: any) => {
    const requestId = requireRequestId(req.headers as any);
    const parse = PushTokenSchema.safeParse(req.body);
    if (!parse.success) {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }
    const { userId, expoPushToken } = parse.data;
    await upsertPushToken(userId, expoPushToken);
    log('info', 'push_token.upserted', { requestId, userId, route: '/user/push-token' });
    res.json({ ok: true });
  });

  // Stubs so the mobile app can still run even if PII endpoints aren't implemented in this reference server.
  router.post('/pii/preview', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));
  router.post('/pii/approve', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));

  return router;
}
