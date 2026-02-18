# Pryv Mobile - Complete Rebuild Spec (Standalone, Deep Detail)

This file is the **single source of truth** for rebuilding the Pryv mobile app and reference backend from scratch when no other repository files are available.

It is intentionally exhaustive, with strong emphasis on:
- runtime architecture,
- message streaming internals,
- background/resume behavior,
- API contracts,
- auth model,
- subscriptions,
- PII workflow,
- diagnostics and debugging strategy.

---

## 0) Product Summary

Pryv is a wallet-authenticated mobile AI chat app with:
- multi-provider model routing,
- multimodal attachments (images, PDFs, video),
- optional PII preview/approval redaction workflow,
- subscription handling (Apple IAP and Stripe),
- robust streaming with disconnect-safe backend jobs,
- diagnostics capture designed to avoid sensitive payload retention.

---

## 1) Runtime Topology

### 1.1 Frontend Layers

- **Routing/UI**: Expo Router + React Native screens/components.
- **State providers**:
  - `AccountProvider` (identity/auth/user payload),
  - `SubscriptionProvider`,
  - `ChatHistoryProvider`,
  - `ChatProvider`,
  - `ThemeProvider`,
  - `NotificationsProvider`.
- **Hook layer**:
  - `useChat` (core stream state machine + request execution),
  - `useChatHistory` (chat listing/detail fetch + optimistic merge),
  - `useSubscription` (Apple/Stripe selection),
  - `useAppleIapSubscription`, `useStripeSubscription`,
  - `useSpeechToText`.
- **Utility layer**:
  - request/auth helpers,
  - NDJSON parser/stream transport,
  - attachment normalization/compression,
  - diagnostics ring buffer.

### 1.2 Backend Layers (Reference)

- Express router with CORS and JSON body parsing.
- In-memory user/chat/job state.
- Job worker with event emitter.
- NDJSON stream endpoint(s):
  - direct prompt stream,
  - attachable stream by job ID.
- Best-effort push notification sender.

---

## 2) Exact Dependencies and Platform Assumptions

### 2.1 Client Core Versions

- Expo `53.0.13`
- React `19.0.0`
- React Native `0.79.2`
- expo-router `5.0.3`
- thirdweb `^5.105.33`
- react-native-iap `^14.4.46`
- react-native-quick-crypto `0.7.13`
- whisper.rn `^0.5.5`

### 2.2 Backend (Reference) Packages

- `express`
- `cors`
- `zod`
- Node `fetch` runtime (Node 18+)

### 2.3 Local Environment

- macOS dev machine recommended (for iOS + Android parity).
- Xcode for iOS native build chain.
- Android Studio and SDK for Android build chain.

---

## 3) Environment Variables (Complete)

Create `.env`:

```env
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=
EXPO_PUBLIC_TEE_ENCLAVE_URL=
THIRDWEB_SECRET_KEY=
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true
EXPO_PUBLIC_APP_PASSWORD=
EXPO_PUBLIC_APP_SCHEME=com.pryv.xyz
EXPO_PUBLIC_TELEGRAM_URL=
EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY=false
EXPO_PUBLIC_ENABLE_DIAGNOSTICS=false

# Speech-to-text (optional)
EXPO_PUBLIC_ASR_MODEL_BASE_URL=
EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL=
EXPO_PUBLIC_ASR_WEB_MODEL_ID=Xenova/whisper-base
EXPO_PUBLIC_ASR_PRELOAD_ON_START=true

# On-chain asset configuration
EXPO_PUBLIC_CHAIN_ID=466
EXPO_PUBLIC_RPC_URL=
EXPO_PUBLIC_TIER_NFT_ADDRESS=
EXPO_PUBLIC_BASIC_NFT_ADDRESS=
EXPO_PUBLIC_PRO_NFT_ADDRESS=
EXPO_PUBLIC_BASIC_TOKEN_ID=0
EXPO_PUBLIC_PRO_TOKEN_ID=1
EXPO_PUBLIC_PRYV_TOKEN_ADDRESS=
```

### 3.1 Must-Have for App Boot

- `EXPO_PUBLIC_THIRDWEB_CLIENT_ID`
- `EXPO_PUBLIC_TEE_ENCLAVE_URL`

### 3.2 Optional but Behavior-Changing

- `EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY=true`:
  - duplicates auth material in query params for legacy backend compatibility.
- `EXPO_PUBLIC_ENABLE_DIAGNOSTICS=true`:
  - forces diagnostics capture in non-dev runtime.
- `EXPO_PUBLIC_APP_SCHEME`:
  - deep-link return target for Stripe portal/checkout and internal routes.

---

## 4) Boot Sequence and Provider Ordering

The root layout composes providers in this order:

1. `ThirdwebProvider`
2. `AccountProvider`
3. `NotificationsProvider`
4. `SubscriptionProvider`
5. `ChatHistoryProvider`
6. `ChatProvider`
7. `ThemeProvider`

Why this order matters:
- `AccountProvider` must resolve `userHash` before chat/subscription hooks authenticate requests.
- `ChatHistoryProvider` and `SubscriptionProvider` depend on authenticated account context.
- `ChatProvider` depends on both account and chat-history facilities.

---

## 5) Authentication Model (Wallet Signature + User Hash)

### 5.1 Frontend Auth Message Format

All protected operations use messages shaped like:

```text
Pryv TEE | action=<action> | nonce=<uuid> | ts=<iso8601>
```

Key points:
- A new nonce is generated per action invocation.
- Signature is created by wallet sign-message.
- Headers sent:
  - `x-wallet-address`
  - `x-auth-message`
  - `x-auth-sig`

### 5.2 User Hash Bootstrap

`AccountProvider` flow:

1. user connects wallet
2. client signs `action=user_hash` message
3. `GET /user-hash` with auth headers
4. backend returns 64-char hex `userHash`
5. client caches hash by wallet address in AsyncStorage
6. client fetches `/user?userHash=...` with `action=user_read`

### 5.3 Validation Rule

`userHash` is valid iff:
- exactly 64 chars,
- all hex.

---

## 6) Chat Architecture

### 6.1 Main Hook Responsibilities (`useChat`)

- Owns chat status state:
  - `ready`, `submitted`, `streaming`, `error`
- Builds request payload with:
  - model/provider,
  - tools (e.g., web search),
  - attachment transforms,
  - redaction controls.
- Creates and controls NDJSON request stream.
- Emits streaming UI chunks with smoothing.
- Finalizes assistant message and pushes to state.
- Handles cancellation and stale update protection.

### 6.2 Screen-Level Orchestration (`app/chat.tsx`)

`ChatScreen` adds:
- model selection UX,
- drawer/history interactions,
- background/foreground resume reconciliation,
- PII approval modal orchestration,
- optimistic history title updates,
- stream-follow auto-scroll policy.

---

## 7) Streaming Internals (Critical)

This section is the core implementation contract.

## 7.1 Streaming Transport

Transport is newline-delimited JSON from backend:
- MIME: `application/x-ndjson`
- event unit: one JSON object per line

Frontend uses XHR-based incremental parser (`utils/ndjson.ts`) for React Native compatibility.

### 7.1.1 NDJSON event union (expected)

- `{"jobId":"...","assistantMessageId":"...","accepted":true}`
- `{"w":["token1","token2"]}` (token chunk)
- `{"piiParameters":{"<TYPE_1>":"replacement"}}`
- `{"geminiMetadata":{...}}`
- `{"xaiMetadata":{...}}`
- `{"complete":true,"assistantMessage":{...}}`
- `{"error":"..."}`
- limit shape:
  - `{"limit_reached":true,...}` or
  - `{"limitReached":true,...}`

### 7.1.2 Stream connection and parser behavior

Parser behavior:
- maintains `buffer` for partial lines.
- supports accidental multi-line JSON fallback via `multiLineBuffer`.
- logs diagnostic events for:
  - open,
  - first chunk latency,
  - chunk gap,
  - large chunk,
  - status / errors / abort.
- inactivity timeout starts only after first data chunk.

### 7.1.3 Abort semantics

Client stop:
- aborts XHR signal.
- parser throws `AbortError`.
- caller treats this as expected stop and avoids false “error” finalization.

---

## 7.2 Frontend Stream State Machine

Within `useChat.sendPromptRequest`:

1. Validate limits and auth context.
2. Append user message locally.
3. Set status `submitted`.
4. Create request token to invalidate stale updates.
5. Start streaming request.
6. Transition to `streaming`.
7. Process NDJSON objects until complete/error/abort.
8. Finalize assistant message.
9. Return to `ready`.

### 7.2.1 Stale update prevention

Two guards protect against ghost updates:
- active chat ID guard,
- request token guard.

Any late stream chunk from older request/chat is ignored.

### 7.2.2 Token concatenation algorithm

`appendStreamTokens` rules:
- preserves model-provided leading/trailing whitespace when present.
- inserts synthetic space only when needed.
- avoids spaces around punctuation.
- avoids breaking contractions (`'s`, `'t`, etc.).

Goal: prevent `Helloworld` and prevent malformed punctuation spacing.

### 7.2.3 UI smoothing strategy

Raw tokens are not always rendered 1:1.
Instead:
- queue incoming appended chars,
- flush at fixed tick (`~40ms`),
- take fixed chars per tick (`~18`),
- emit haptic at throttled interval.

This reduces jank and creates stable incremental render cadence.

### 7.2.4 Completion logic

On `complete`:
- if content exists, finalize with:
  - hydrated PII replacements,
  - final metadata attachment,
  - optional redaction count summary.
- clear transient stream state and set `ready`.
- trigger onFinish callback into chat provider for history upsert.

### 7.2.5 Async acceptance mode

When async preferred:
- request sends `Prefer: respond-async`.
- backend may return `accepted=true + jobId` and end stream.
- client returns `{mode:'async'}` and relies on screen-level reconcile loop.

---

## 7.3 Backgrounding, Foregrounding, Resume Reconcile

### 7.3.1 Problem addressed

Mobile app backgrounding can kill/suspend network streams while backend generation still runs.

### 7.3.2 Strategy in `app/chat.tsx`

- Do **not** cancel backend job on client disconnect/background.
- On foreground:
  - if stream likely interrupted, run reconcile:
    - poll `/chat` with backoff until assistant response persisted,
    - update active chat messages/history once found.

### 7.3.3 Reconcile anchors

Screen stores in-flight anchors:
- `anchorChatId`
- `anchorMessageId`
- `anchorStartedAt`

Poll success condition:
- assistant message appears after anchor context.

### 7.3.4 Backoff cadence

Suggested current behavior:
- fast window first ~20s with 1-2s cadence,
- then 3-5s cadence,
- total max wait aligned with backend job max horizon (~240s).

---

## 7.4 Backend Streaming Semantics

Reference backend rules:

1. `POST /prompt` validates request and persists user message immediately.
2. Job is created and launched async (`runJob`).
3. Stream attaches to job emitter:
   - `token`
   - `completed`
   - `failed`
4. If client disconnects, stream detaches but job continues.
5. Job completion persists assistant message into chat storage.
6. Optional push notification sent to registered tokens.

This is the key disconnect-safe contract.

---

## 7.5 Stream Failure Modes and Handling

### Frontend

- Network failure => parser throws, chat state -> `error`.
- Abort by user => treated as graceful stop (not hard error).
- Empty response => treated as transport error.
- Limit-reached payload => stop stream and show upgrade path.

### Backend

- parse/validation failure => HTTP 400 with code.
- job exception => emit failed event + status persisted.
- stream disconnect => warning log only, no job cancel.

---

## 8) PII Workflow

Two modes:

1. **Immediate send** (no approval):
   - prompt request includes redaction config.
2. **Approval required**:
   - call `/pii/preview`,
   - display preview and controls,
   - call `/pii/approve`,
   - send final prompt with `piiDraftId` + `piiApprovalToken`.

Hydration:
- assistant content may include placeholders.
- client replaces placeholders with safe hydrated display values.
- UI can annotate detected redaction segments.

Video caveat:
- video uploads force PII redaction off in current implementation.

---

## 9) Attachments Pipeline

Types:
- image
- pdf
- video

Rules:
- images can be auto-compressed and converted to JPEG for payload limits.
- PDFs converted to base64.
- video mostly sent as file URI via multipart when required.

Limits from constants:
- max image bytes and count,
- max PDF bytes/pages,
- max video size/count.

---

## 10) Subscription System

### 10.1 Selection

`useSubscription` picks provider:
- iOS + enabled + user context => Apple IAP path
- else => Stripe path

### 10.2 Apple IAP

- StoreKit connection init.
- Product fetch by SKU map.
- purchase listeners:
  - verify via `/apple-iap/verify`,
  - finish transaction,
  - refresh status.
- restore purchases supported.

### 10.3 Stripe

- create checkout session:
  - `/api/mobile/subscribe-simple`
- status check:
  - `/api/mobile/subscription-status`
- customer portal:
  - `/api/mobile/create-portal-session`
- return via deep links.

---

## 11) Diagnostics and Observability

Diagnostics subsystem:
- bounded ring buffer (AsyncStorage-backed),
- sanitized by key policy (drops sensitive keys),
- optional verbose mode,
- export as NDJSON string,
- subscriber model for live diagnostics screen updates.

Streaming diagnostics events include:
- request start,
- first token latency,
- token gap,
- UI tick gap,
- async acceptance,
- completion/error/abort,
- ndjson transport status.

---

## 12) Deep Link Routing

Handled in root layout:
- payment success/cancel routes,
- manage/subscription returns,
- chat deeplink.

`+native-intent` redirects unknown system links to root except wallet callbacks.

---

## 13) File/Module Blueprint for Rebuild

### App routes
- `app/_layout.tsx`
- `app/index.tsx`
- `app/login.tsx`
- `app/chat.tsx`
- `app/manage.tsx`
- `app/subscription.tsx`
- `app/diagnostics.tsx`

### Core providers
- `providers/AccountProvider.tsx`
- `providers/ChatProvider.tsx`
- `providers/ChatHistoryProvider.tsx`
- `providers/SubscriptionProvider.tsx`
- `providers/ThemeProvider.tsx`
- `providers/NotificationsProvider.tsx`

### Chat and streaming internals
- `hooks/useChat.ts`
- `utils/ndjson.ts`
- `hooks/useChatHistory.ts`
- `utils/piiSegments.ts`

### Subscription internals
- `hooks/useSubscription.ts`
- `hooks/useAppleIapSubscription.ts`
- `hooks/useStripeSubscription.ts`
- `services/stripeService.ts`
- `subscriptions/api.ts`
- `subscriptions/constants.ts`

### Backend reference
- `backend/src/index.ts`
- `backend/src/routes.ts`
- `backend/src/jobs.ts`
- `backend/src/state.ts`
- `backend/src/ndjson.ts`
- `backend/src/push.ts`
- `backend/src/log.ts`
- `backend/src/ids.ts`
- `backend/src/types.ts`

---

## 14) Verbatim Streaming-Critical Source

The following are copied directly because they are central to correct streaming behavior.

### 14.1 `backend/src/ndjson.ts`

```ts
import type { Response } from 'express';

export function setNdjsonHeaders(res: Response) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.socket?.setNoDelay(true);
}

export function writeNdjson(res: Response, obj: unknown) {
  res.write(`${JSON.stringify(obj)}\n`);
}
```

### 14.2 `backend/src/jobs.ts`

```ts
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

    const hasWebSearch = tools.includes('web_search');
    if (hasWebSearch) {
      log('info', 'job.web_search_simulated', { requestId, jobId, userId, chatId });
      await sleep(1200);
    }

    const baseAnswer =
      `Response (mock)\n` +
      `- provider: ${provider || 'unknown'}\n` +
      `- modelId: ${modelId || 'unknown'}\n` +
      `\n` +
      `You said: ${promptText || '[empty]'}\n`;

    const tokens = baseAnswer.split(/(\s+)/).filter((t) => t.length > 0);
    let output = '';
    for (const token of tokens) {
      output += token;
      await updateJob(jobId, { output });
      emit(jobId, 'token', token);
      await sleep(35);
    }

    await updateJob(jobId, { status: 'completed', output });
    const finalJob = (await updateJob(jobId, {}))!;

    await appendMessage(userId, chatId, {
      id: assistantMessageId,
      role: 'assistant',
      content: output,
      createdAt: Date.now(),
    });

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
    log('info', 'job.completed', { requestId, jobId, userId, chatId, extra: { bytes: output.length } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failed = (await updateJob(jobId, { status: 'failed', error: message }))!;
    emit(jobId, 'failed', failed);
    log('error', 'job.failed', { requestId, jobId, userId, chatId, extra: { error: message } });
  }
}
```

### 14.3 `backend/src/routes.ts` (streaming endpoints)

```ts
import type { Request, Response } from 'express';
import express from 'express';
import { z } from 'zod';
import { requireRequestId } from './ids.js';
import { log } from './log.js';
import { appendMessage, createJob, getChat, getJob, listChats, upsertPushToken } from './state.js';
import { getJobEmitter, runJob } from './jobs.js';
import { setNdjsonHeaders, writeNdjson } from './ndjson.js';

const PromptRequestSchema = z
  .object({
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

export function buildRouter() {
  const router = express.Router();

  router.get('/chat-history', async (req: any, res: any) => {
    const userId = String(req.query.userId ?? '').trim();
    const chats = await listChats(userId);
    res.json(chats);
  });

  router.get('/chat', async (req: any, res: any) => {
    const userId = String(req.query.userId ?? '').trim();
    const chatId = String(req.query.chatId ?? '').trim();
    const chat = await getChat(userId, chatId);
    if (!chat) return res.status(404).json({ error: 'chat not found' });
    res.json({
      messages: chat.messages,
      piiParameters: chat.piiParameters ?? {},
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
    });
  });

  router.post('/prompt', async (req: Request, res: Response) => {
    const requestId = requireRequestId(req.headers as any);
    const parse = PromptRequestSchema.safeParse(req.body);
    if (!parse.success) return res.status(400).json({ code: 'invalid_request', cause: 'Invalid prompt payload' });

    const payload = parse.data;
    const userId = payload.userId;
    const chatId = payload.chatId;
    const userMessageId = payload.message?.id || undefined;
    const createdAt = payload.message?.createdAt || Date.now();
    const promptText = String(payload.message?.content ?? '').trim();

    if (userMessageId) {
      await appendMessage(userId, chatId, {
        id: userMessageId,
        role: 'user',
        content: promptText,
        createdAt,
      });
    }

    const job = await createJob({ requestId, userId, chatId });
    void runJob(job, payload);

    const prefer = String(req.headers['prefer'] || '').toLowerCase();
    const noStream = String((req.query as any)?.noStream || '') === '1' || prefer.includes('respond-async');
    if (noStream) {
      return res.status(202).json({
        accepted: true,
        requestId,
        jobId: job.id,
        chatId,
        assistantMessageId: job.assistantMessageId,
        userMessageId,
      });
    }

    setNdjsonHeaders(res);
    writeNdjson(res, { jobId: job.id, assistantMessageId: job.assistantMessageId, accepted: true });

    const emitter = getJobEmitter(job.id);
    const onToken = (token: string) => writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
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
      cleanup();
      log('warn', 'prompt.stream_disconnected', { requestId, jobId: job.id, userId, chatId, route: '/prompt' });
    });
  });

  router.get('/prompt/jobs/:jobId/stream', async (req: any, res: any) => {
    const jobId = String(req.params.jobId || '').trim();
    const job = await getJob(jobId);
    if (!job) return res.status(404).json({ error: 'job not found' });

    setNdjsonHeaders(res);
    if (job.output) writeNdjson(res, { w: [job.output], assistantMessageId: job.assistantMessageId });
    if (job.status === 'completed') {
      writeNdjson(res, {
        complete: true,
        assistantMessageId: job.assistantMessageId,
        assistantMessage: { id: job.assistantMessageId, content: job.output, createdAt: job.updatedAt },
      });
      return res.end();
    }

    const emitter = getJobEmitter(jobId);
    const onToken = (token: string) => writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
    const onCompleted = async () => {
      const latest = await getJob(jobId);
      writeNdjson(res, {
        complete: true,
        assistantMessageId: job.assistantMessageId,
        assistantMessage: { id: job.assistantMessageId, content: latest?.output ?? '', createdAt: Date.now() },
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
    req.on('close', () => {
      emitter.off('token', onToken);
      emitter.off('completed', onCompleted);
      emitter.off('failed', onFailed);
    });
  });

  router.post('/user/push-token', async (req: any, res: any) => {
    const { userId, expoPushToken } = req.body || {};
    await upsertPushToken(userId, expoPushToken);
    res.json({ ok: true });
  });

  router.post('/pii/preview', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));
  router.post('/pii/approve', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));

  return router;
}
```

### 14.4 `utils/ndjson.ts` (frontend transport)

```ts
import { diagLog } from '@/utils/diagnostics';

export async function* streamNdjson(url: string, init?: RequestInit, meta: { requestId?: string } = {}) {
  const queue: Array<{ [key: string]: any } | Error | null> = [];
  let resolveNext: (() => void) | null = null;
  let buffer = '';
  let multiLineBuffer = '';
  const xhr = new XMLHttpRequest();
  xhr.open(init?.method || 'GET', url, true);
  xhr.responseType = 'text';

  if (init?.headers) {
    const headers = init.headers as Record<string, string>;
    Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
  }

  let lastProcessedIndex = 0;
  let streamEnded = false;

  const consumeIncomingText = () => {
    const responseText = xhr.responseText || '';
    const newText = responseText.substring(lastProcessedIndex);
    lastProcessedIndex = responseText.length;
    if (!newText) return;
    buffer += newText;
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        queue.push(JSON.parse(line));
      } catch {
        multiLineBuffer += (multiLineBuffer ? '\n' : '') + line;
        try {
          queue.push(JSON.parse(multiLineBuffer));
          multiLineBuffer = '';
        } catch {
          if (multiLineBuffer.length > 10000) multiLineBuffer = '';
        }
      }
      if (resolveNext) {
        resolveNext();
        resolveNext = null;
      }
    }
  };

  xhr.onprogress = consumeIncomingText;
  xhr.onreadystatechange = () => {
    if (xhr.readyState === 3 || xhr.readyState === 4) consumeIncomingText();
  };

  xhr.onload = () => {
    streamEnded = true;
    if (xhr.status < 200 || xhr.status >= 300) {
      queue.push(new Error(`HTTP ${xhr.status}: ${xhr.statusText}`));
    } else {
      if (buffer.trim()) {
        try { queue.push(JSON.parse(buffer.trim())); } catch {}
      }
      if (multiLineBuffer.trim()) {
        try { queue.push(JSON.parse(multiLineBuffer.trim())); } catch {}
      }
      queue.push(null);
    }
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  xhr.onerror = () => {
    if (!streamEnded) {
      streamEnded = true;
      queue.push(new Error('Network request failed'));
      if (resolveNext) {
        resolveNext();
        resolveNext = null;
      }
    }
  };

  if (init?.signal) {
    init.signal.addEventListener('abort', () => {
      if (streamEnded) return;
      xhr.abort();
      streamEnded = true;
      const abortError = new Error('Request aborted');
      (abortError as any).name = 'AbortError';
      queue.push(abortError);
      if (resolveNext) {
        resolveNext();
        resolveNext = null;
      }
      void diagLog('ndjson.abort', { requestId: meta.requestId });
    });
  }

  xhr.send(init?.body as any);

  while (true) {
    if (queue.length === 0) {
      await new Promise<void>((r) => {
        resolveNext = r;
      });
    }
    const item = queue.shift();
    if (item === null) break;
    if (item instanceof Error) throw item;
    if (item) yield item;
  }
}
```

---

## 15) Rebuild Checklist (Step-by-Step)

1. Scaffold Expo app with TypeScript and Expo Router.
2. Add dependencies listed in section 2.
3. Add config files:
   - `app.json`,
   - `metro.config.js`,
   - `babel.config.js`,
   - `tsconfig.json`.
4. Implement auth utilities and headers.
5. Implement account provider with user hash bootstrap and user fetch.
6. Implement chat provider + `useChat`.
7. Implement NDJSON transport helper.
8. Implement chat history provider + hook.
9. Implement `ChatScreen` with:
   - submit,
   - stream rendering,
   - stop,
   - resume reconcile loop.
10. Implement backend routes/state/jobs/ndjson exactly with disconnect-safe semantics.
11. Implement attachment pipeline and limits.
12. Implement PII preview/approve and hydration.
13. Implement subscription abstraction and provider-specific hooks.
14. Implement diagnostics capture and diagnostics screen.
15. Implement push token registration + notification deep-link routing.

---

## 16) Test Plan (Streaming-Focused)

### 16.1 Happy Path

- Send plain text prompt:
  - see status transition `submitted -> streaming -> ready`.
  - see incremental token updates.
  - final assistant message persists in chat history.

### 16.2 Stop Behavior

- Start generation and press stop.
- Verify stream abort:
  - no crash,
  - no forced error toast,
  - status returns `ready`.

### 16.3 Background/Resume

- Send prompt.
- Background app mid-stream.
- Wait for backend completion.
- Foreground app.
- Verify reconcile fetch updates chat with final assistant message.

### 16.4 Disconnect Safety

- Kill network during stream.
- Backend still completes job.
- Return network and fetch `/chat`.
- Assistant message should exist in persisted chat.

### 16.5 Async mode

- Trigger async preference path.
- Verify accepted payload with `jobId`.
- Verify polling/reconcile path populates final response.

---

## 17) Production Hardening Requirements

If shipping beyond reference:
- durable DB storage for users/chats/jobs,
- idempotent request handling by request ID,
- strict auth middleware with replay protection windows,
- robust queue system (BullMQ/Temporal/SQS workers),
- structured logging + tracing IDs,
- retry/backoff for push delivery and external provider calls,
- rate limiting and payload-size enforcement.

---

## 18) Final Notes

- This file intentionally does **not** replace existing `README.md`.
- This file is the standalone reconstruction spec.
- The most critical correctness boundary is streaming:
  - do not tie job lifecycle to HTTP connection lifecycle,
  - persist assistant completion independently,
  - reconcile on foreground reliably.

---

## 19) Streaming Verbatim Appendix (Line-Indexed)

The following blocks are direct line-indexed source dumps from the implementation so you can reproduce logic exactly.  
(`L###:` prefixes are line indices from source extraction.)

### 19.1 `hooks/useChat.ts` - send pipeline and stream finalization (verbatim dump)

```ts
L424:  const sendPromptRequest = useCallback(
L425:    async ({
L426:      promptPayload,
L427:      userMessage,
L428:      requestId,
L429:      preferAsync: preferAsyncOverride,
L430:    }: SendPromptOptions): Promise<SendPromptResult | void> => {
L431:      if (limitInfo?.limitReached) {
L432:        console.warn('🚫 [CHAT] Usage limit reached, blocking new prompt submission');
L433:        throw new Error('Usage limit reached');
L434:      }
L435:
L436:      const resolvedUserId = userId || promptPayload.userId;
L437:      if (!resolvedUserId || resolvedUserId.length < 10) {
L438:        console.error('❌ [CHAT] Cannot send prompt: userId not ready');
L439:        throw new Error('Cannot send prompt: userId not ready');
L440:      }
L441:
L442:      const resolvedRequestId = requestId || generateUuid();
L443:      const requestChatId = promptPayload.chatId;
L444:      const requestToken = ++requestTokenRef.current;
L445:      const isChatActive = () => activeChatIdRef.current === requestChatId;
L446:      const isRequestActive = () => requestTokenRef.current === requestToken;
L447:      const requestStartedAt = Date.now();
L448:      let jobId: string | undefined;
L449:      let loggedFirstToken = false;
L450:      void diagLog('chat.request.start', {
L451:        chatId: requestChatId,
L452:        requestId: resolvedRequestId,
L453:        modelId: promptPayload.modelId,
L454:        provider: promptPayload.provider,
L455:        tools: promptPayload.tools,
L456:      });
L457:      const setStatusIfActive = (nextStatus: ChatStatus) => {
L458:        setStatus((current) => (isChatActive() && isRequestActive() ? nextStatus : current));
L459:      };
L460:      const setDataStreamIfActive = (nextData: StreamData | null) => {
L461:        setDataStream((current) => (isChatActive() && isRequestActive() ? nextData : current));
L462:      };
L463:      const updateMessagesIfActive = (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
L464:        setMessages((prev) => (isChatActive() && isRequestActive() ? updater(prev) : prev));
L465:      };
L466:
L467:      const STREAM_HAPTIC_MIN_INTERVAL_MS = 200;
L468:      const STREAM_UI_TICK_MS = 40;
L469:      const STREAM_UI_CHARS_PER_TICK = 18;
L470:      const STREAM_TOKEN_GAP_LOG_MS = 800;
L471:      const STREAM_UI_GAP_LOG_MS = 300;
L472:      let lastStreamHapticAt = 0;
L473:      let lastStreamTokenAt = 0;
L474:      let lastStreamUiTickAt = 0;
L475:      let didHapticCompletion = false;
L476:      let didHapticError = false;
L477:      const hapticStreamTickThrottled = () => {
L478:        const now = Date.now();
L479:        if (now - lastStreamHapticAt < STREAM_HAPTIC_MIN_INTERVAL_MS) return;
L480:        lastStreamHapticAt = now;
L481:        hapticLight();
L482:      };
L483:      const hapticCompletionOnce = () => {
L484:        if (didHapticCompletion) return;
L485:        didHapticCompletion = true;
L486:        hapticHeavy();
L487:      };
L488:      const hapticErrorOnce = () => {
L489:        if (didHapticError) return;
L490:        didHapticError = true;
L491:        hapticError();
L492:      };
L493:
L494:      // Request send haptic (after validation succeeds)
L495:      hapticMedium();
L496:
L497:      updateMessagesIfActive((prev) => [...prev, userMessage]);
L498:      setStatusIfActive('submitted');
L499:      lastPromptRef.current = userMessage.content;
L500:
L501:      const controller = new AbortController();
L502:      controllerRef.current = controller;
L503:      const abortStream = () => {
L504:        if (!controller.signal.aborted) {
L505:          controller.abort();
L506:        }
L507:      };
L508:
L509:      const piiCache: Record<string, Record<string, string>> = {};
L510:      const piiCountsByMessageId: Record<string, PiiRedactionCount[]> = {};
L511:      const registerPiiParameters = (assistantId: string, params: Record<string, string>) => {
L512:        piiCache[assistantId] = {
L513:          ...(piiCache[assistantId] || {}),
L514:          ...params,
L515:        };
L516:      };
L517:
L518:      const getPiiParametersForAssistant = (assistantId?: string) => {
L519:        if (!assistantId) return undefined;
L520:        return piiCache[assistantId];
L521:      };
L522:
L523:      const getPiiCountsForMessage = (messageId?: string) => {
L524:        if (!messageId) return undefined;
L525:        return piiCountsByMessageId[messageId];
L526:      };
L527:
L528:      let streamContent = '';
L529:      let streamDisplayContent = '';
L530:      let streamQueuedContent = '';
L531:      let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;
L532:      let streamCompleted = false;
L533:      let pendingAssistantMessage: { id?: string; content: string; createdAt?: number } | null = null;
L534:      const fallbackStreamId = generateId();
L535:      let assistantMessageId: string | null = null;
L536:      const resolveAssistantId = (incomingId?: string) => {
L537:        if (incomingId) {
L538:          assistantMessageId = incomingId;
L539:        }
L540:        return assistantMessageId || fallbackStreamId;
L541:      };
L542:
L543:      const stopStreamTicker = () => {
L544:        if (!streamFlushTimer) return;
L545:        clearTimeout(streamFlushTimer);
L546:        streamFlushTimer = null;
L547:      };
L548:
L549:      const renderStreamDisplay = () => {
L550:        const liveAssistantId = resolveAssistantId();
L551:        const replacements = getPiiParametersForAssistant(liveAssistantId);
L552:        const { text: displayContent, segments } = hydrateContentWithPii(
L553:          unwrapLinkOnlyCodeFences(streamDisplayContent),
L554:          replacements
L555:        );
L556:        const countsForStream =
L557:          getPiiCountsForMessage(liveAssistantId) ??
L558:          (replacements ? summarizePiiPlaceholders(Object.keys(replacements)) : undefined);
L559:        setDataStreamIfActive({
L560:          messageId: liveAssistantId,
L561:          content: displayContent,
L562:          piiSegments: segments.length > 0 ? segments : undefined,
L563:          piiRedactionCounts: countsForStream && countsForStream.length > 0 ? countsForStream : undefined,
L564:        });
L565:      };
L566:
L567:      const markRequestDone = () => {
L568:        stopStreamTicker();
L569:        streamContent = '';
L570:        streamDisplayContent = '';
L571:        streamQueuedContent = '';
L572:        streamCompleted = false;
L573:        pendingAssistantMessage = null;
L574:        setDataStreamIfActive(null);
L575:        setStatusIfActive('ready');
L576:        abortStream();
L577:      };
L578:```

### 19.2 `hooks/useChat.ts` - stream event loop and async/limit/error branches (verbatim dump)

```ts
L841:        for await (const obj of ndjsonStream) {
L842:          if (!isChatActive() || !isRequestActive()) {
L843:            abortStream();
L844:            return;
L845:          }
L846:
L847:          // Job metadata from job-backed backends (first event often includes jobId).
L848:          if (obj?.jobId && typeof obj.jobId === 'string') {
L849:            jobId = obj.jobId;
L850:            void diagLog('chat.request.job_meta', {
L851:              chatId: requestChatId,
L852:              requestId: resolvedRequestId,
L853:              jobId,
L854:            });
L855:            onJobMeta?.({
L856:              requestId: resolvedRequestId,
L857:              chatId: requestChatId,
L858:              jobId,
L859:              assistantMessageId: obj.assistantMessageId,
L860:            });
L861:          }
L862:          if (obj.assistantMessageId) {
L863:            resolveAssistantId(obj.assistantMessageId);
L864:          }
L865:
L866:          if (obj.piiParameters) {
L867:            const targetId = obj.assistantMessageId || assistantMessageId || fallbackStreamId;
L868:            registerPiiParameters(targetId, obj.piiParameters);
L869:
L870:            const nextCounts = summarizePiiPlaceholders(Object.keys(obj.piiParameters));
L871:            piiCountsByMessageId[targetId] = nextCounts;
L872:
L873:            // Also attach to the user's prompt message so they can see what PII triggered.
L874:            if (nextCounts.length > 0) {
L875:              updateMessagesIfActive((prev) =>
L876:                prev.map((msg) =>
L877:                  msg.id === userMessage.id
L878:                    ? {
L879:                        ...msg,
L880:                        metadata: {
L881:                          ...(msg.metadata || {}),
L882:                          piiRedactionCounts: nextCounts,
L883:                        },
L884:                      }
L885:                    : msg
L886:                )
L887:              );
L888:            }
L889:          }
L890:
L891:          if (obj.geminiMetadata) {
L892:            geminiMetadata = obj.geminiMetadata;
L893:          }
L894:
L895:          if (obj.xaiMetadata) {
L896:            xaiMetadata = obj.xaiMetadata;
L897:          }
L898:
L899:          if (obj.w) {
L900:            hapticStreamTickThrottled();
L901:            if (!loggedFirstToken) {
L902:              loggedFirstToken = true;
L903:              void diagLog('chat.request.first_token', {
L904:                chatId: requestChatId,
L905:                requestId: resolvedRequestId,
L906:                msSinceStart: Date.now() - requestStartedAt,
L907:                jobId,
L908:              });
L909:            }
L910:            const tokens = Array.isArray(obj.w) ? obj.w.map((t: any) => String(t ?? '')) : [String(obj.w ?? '')];
L911:            const now = Date.now();
L912:            if (lastStreamTokenAt) {
L913:              const gapMs = now - lastStreamTokenAt;
L914:              if (gapMs >= STREAM_TOKEN_GAP_LOG_MS) {
L915:                void diagLog('chat.stream.token_gap', {
L916:                  chatId: requestChatId,
L917:                  requestId: resolvedRequestId,
L918:                  jobId,
L919:                  ms: gapMs,
L920:                  msSinceStart: now - requestStartedAt,
L921:                  tokens: tokens.length,
L922:                  queuedChars: streamQueuedContent.length,
L923:                });
L924:              }
L925:            }
L926:            lastStreamTokenAt = now;
L927:            const previousStreamContent = streamContent;
L928:            streamContent = appendStreamTokens(streamContent, tokens);
L929:            const appended = streamContent.slice(previousStreamContent.length);
L930:            if (appended) {
L931:              streamQueuedContent += appended;
L932:              startStreamTicker(streamDisplayContent.length === 0);
L933:            }
L934:            continue;
L935:          }
L936:
L937:          if (obj.complete) {
L938:            handleStreamComplete(obj.assistantMessage);
L939:            void diagLog('chat.request.complete', {
L940:              chatId: requestChatId,
L941:              requestId: resolvedRequestId,
L942:              msSinceStart: Date.now() - requestStartedAt,
L943:              hadTokens: loggedFirstToken,
L944:              jobId,
L945:            });
L946:            return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L947:          }
L948:
L949:          // Async acceptance mode (server returns JSON then ends without streaming tokens)
L950:          if (obj?.accepted === true && expectAsyncAcceptance) {
L951:            if (typeof obj?.jobId === 'string') {
L952:              jobId = obj.jobId;
L953:              onJobMeta?.({
L954:                requestId: resolvedRequestId,
L955:                chatId: requestChatId,
L956:                jobId,
L957:                assistantMessageId: obj.assistantMessageId,
L958:              });
L959:            }
L960:            void diagLog('chat.request.accepted', {
L961:              chatId: requestChatId,
L962:              requestId: resolvedRequestId,
L963:              jobId: typeof obj?.jobId === 'string' ? obj.jobId : jobId,
L964:            });
L965:            // Do not finalize; reconcile via /chat polling path.
L966:            markRequestDone();
L967:            return { mode: 'async' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L968:          }
L969:
L970:          if (
L971:            typeof obj.limit_reached !== 'undefined' ||
L972:            typeof obj.limitReached !== 'undefined'
L973:          ) {
L974:            const usageLimit: UsageLimitInfo = {
L975:              limitReached: Boolean(obj.limit_reached ?? obj.limitReached),
L976:              daysUntilReset:
L977:                obj.daysUntilReset ?? obj.days_until_reset ?? undefined,
L978:              timeUntilReset:
L979:                obj.timeUntilReset ?? obj.time_until_reset ?? undefined,
L980:              tier: obj.tier ?? undefined,
L981:              usdLeftInPeriod:
L982:                obj.usdLeftInPeriod ?? obj.usd_left_in_period ?? undefined,
L983:              usdSpentInPeriod:
L984:                obj.usdSpentInPeriod ?? obj.usd_spent_in_period ?? undefined,
L985:            };
L986:            console.warn('🚫 [CHAT] Usage limit reached:', usageLimit);
L987:            setLimitInfo(usageLimit);
L988:            markRequestDone();
L989:            void diagLog('chat.request.limit_reached', {
L990:              chatId: requestChatId,
L991:              requestId: resolvedRequestId,
L992:              jobId,
L993:            });
L994:            return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L995:          }
L996:
L997:          if (obj.error) {
L998:            console.error('❌ [CHAT] Stream error:', obj.error);
L999:            hapticErrorOnce();
L1000:            stopStreamTicker();
L1001:            streamContent = '';
L1002:            streamDisplayContent = '';
L1003:            streamQueuedContent = '';
L1004:            streamCompleted = false;
L1005:            pendingAssistantMessage = null;
L1006:            abortStream();
L1007:            setStatusIfActive('error');
L1008:            setDataStreamIfActive(null);
L1009:            void diagLog('chat.request.error', {
L1010:              chatId: requestChatId,
L1011:              requestId: resolvedRequestId,
L1012:              jobId,
L1013:              error: typeof obj.error === 'string' ? obj.error : 'stream_error',
L1014:            });
L1015:            throw new Error(typeof obj.error === 'string' ? obj.error : 'stream_error');
L1016:          }
L1017:        }
L1018:```

### 19.3 `app/chat.tsx` - resume reconcile loop and app-state handling (verbatim dump)

```ts
L942:  const reconcileChatAfterResume = useCallback(async () => {
L943:    if (!userHash || !chatId) {
L944:      return;
L945:    }
L946:    if (resumeReconcileInProgressRef.current) {
L947:      return;
L948:    }
L949:
L950:    const anchorChatId = inFlightChatIdRef.current;
L951:    const anchorMessageId = inFlightUserMessageIdRef.current;
L952:    const anchorStartedAt = inFlightStartedAtRef.current;
L953:    const requestId = inFlightRequestId || generateUuid();
L954:
L955:    console.log('🧭 [CHAT SCREEN] Resume reconcile anchors:', {
L956:      anchorChatId,
L957:      anchorMessageId,
L958:      anchorStartedAt,
L959:      currentChatId: chatId,
L960:    });
L961:
L962:    if (anchorChatId && anchorChatId !== chatId) {
L963:      // User navigated to a different chat; don't reconcile the wrong one.
L964:      return;
L965:    }
L966:
L967:    resumeReconcileInProgressRef.current = true;
L968:    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
L969:
L970:    const hasAssistantAfterAnchor = (messages: any[] | undefined | null): boolean => {
L971:      const list = Array.isArray(messages) ? messages : [];
L972:      if (list.length === 0) return false;
L973:      ...
L1008:      // Backend-recommended minimum working flow:
L1009:      // Poll GET /chat until assistant appears, with backoff, up to 240s.
L1010:      const startedAt = Date.now();
L1011:      const maxWaitMs = 240000; // aligns with PROMPT_JOB_MAX_RUNTIME_MS in backend
L1012:      const fastWindowMs = 20000;
L1013:
L1014:      let attempt = 0;
L1015:      while (Date.now() - startedAt < maxWaitMs) {
L1016:        // Poll cadence:
L1017:        // - first ~20s: every 1–2s
L1018:        // - then: every 3–5s
L1019:        const elapsed = Date.now() - startedAt;
L1020:        const inFastWindow = elapsed < fastWindowMs;
L1021:        const nextDelay =
L1022:          (inFastWindow ? 1000 : 3000) +
L1023:          Math.floor(Math.random() * (inFastWindow ? 1000 : 2000));
L1024:
L1025:        const chatData = await fetchChat(userHash, chatId);
L1026:        if (!chatData?.messages || chatData.messages.length === 0) {
L1027:          attempt += 1;
L1028:          await sleep(nextDelay);
L1029:          continue;
L1030:        }
L1031:
L1032:        const hasAssistant = hasAssistantAfterAnchor(chatData.messages);
L1033:
L1034:        if (!hasAssistant) {
L1035:          console.log('🕰️ [CHAT SCREEN] Resume reconcile: assistant not persisted yet', {
L1036:            chatId,
L1037:            messageCount: chatData.messages.length,
L1038:          });
L1039:          void diagLog('chat.resume.chat_poll', {
L1040:            chatId,
L1041:            requestId,
L1042:            attempt,
L1043:            elapsedMs: elapsed,
L1044:            messageCount: chatData.messages.length,
L1045:          });
L1046:          attempt += 1;
L1047:          await sleep(nextDelay);
L1048:          continue;
L1049:        }
L1050:
L1051:        const formattedMessages = mapApiMessagesToChatMessages(chatId, chatData);
L1052:        if (chatData?.title) {
L1053:          updateLocalChatTitle(chatId, chatData.title);
L1054:        }
L1055:        if (formattedMessages.length > 0) {
L1056:          loadChat(chatId, formattedMessages);
L1057:          syncHistoryWithMessages(chatId, formattedMessages, chatData?.title);
L1058:        }
L1059:        await refreshHistory();
L1060:        setAsyncPending(false);
L1061:        setPromptStatus(null);
L1062:        return;
L1063:      }
L1064:
L1065:      // Timed out: clear the sticky loading state but keep the chat usable.
L1066:      setAsyncPending(false);
L1067:      setPromptStatus({ type: 'info', message: 'Still generating — pull to refresh.' });
L1068:    } catch (error) {
L1069:      console.error('❌ [CHAT SCREEN] Error reconciling chat after resume:', error);
L1070:      setAsyncPending(false);
L1071:    } finally {
L1072:      resumeReconcileInProgressRef.current = false;
L1073:    }
L1074:  }, [
L1075:    chatId,
L1076:    fetchChat,
L1077:    loadChat,
L1078:    mapApiMessagesToChatMessages,
L1079:    refreshHistory,
L1080:    syncHistoryWithMessages,
L1081:    updateLocalChatTitle,
L1082:    userHash,
L1083:  ]);
L1207:  useEffect(() => {
L1208:    const handleAppStateChange = (nextAppState: AppStateStatus) => {
L1209:      const previousState = appStateRef.current;
L1210:      appStateRef.current = nextAppState;
L1211:
L1212:      void diagLog('chat.appstate', {
L1213:        previousState,
L1214:        nextAppState,
L1215:        status,
L1216:        isStreaming: isStreamingRef.current,
L1217:        uiStreaming: uiStreamingRef.current,
L1218:        chatId,
L1219:      });
L1221:      if ((nextAppState === 'background' || nextAppState === 'inactive') && isStreamingRef.current) {
L1222:        // IMPORTANT: Do NOT explicitly abort here.
L1223:        // iOS may suspend networking; explicitly aborting tends to cancel server work.
L1224:        // Instead, mark that we should reconcile on foreground.
L1225:        backgroundAbortedRef.current = true;
L1226:        shouldRefreshOnActiveRef.current = true;
L1227:      }
L1229:      const returningToActive =
L1230:        nextAppState === 'active' && (previousState === 'background' || previousState === 'inactive');
L1232:      if (returningToActive) {
L1233:        // If we intentionally aborted due to backgrounding, immediately reconcile.
L1234:        if (backgroundAbortedRef.current) {
L1235:          backgroundAbortedRef.current = false;
L1236:          void diagLog('chat.resume.reconcile_trigger', { reason: 'background_aborted', chatId, status });
L1237:          reconcileChatAfterResume();
L1238:          return;
L1239:        }
L1240:        // If the UI still thinks we're streaming, iOS likely suspended the stream.
L1241:        // Reconcile from server state even if we missed the background flag (race conditions).
L1242:        if (uiStreamingRef.current) {
L1243:          shouldRefreshOnActiveRef.current = false;
L1244:          // No delay-based “fix”: reconcile immediately on foreground.
L1245:          void diagLog('chat.resume.reconcile_trigger', { reason: 'ui_streaming', chatId, status });
L1246:          reconcileChatAfterResume();
L1247:          return;
L1248:        }
L1249:      }
L1250:    };
L1252:    const subscription = AppState.addEventListener('change', handleAppStateChange);
L1253:    return () => {
L1254:      subscription.remove();
L1255:      if (resumeGraceTimerRef.current) {
L1256:        clearTimeout(resumeGraceTimerRef.current);
L1257:        resumeGraceTimerRef.current = null;
L1258:      }
L1259:    };
L1260:  }, [reconcileChatAfterResume, refreshActiveChat, stop]);
```

### 19.4 `utils/ndjson.ts` - transport error/abort behavior (verbatim dump)

```ts
L261:  xhr.onerror = () => {
L262:    const error = new Error('Network request failed');
L263:    
L264:    // Clear timeout interval
L265:    if (timeoutCheckInterval) {
L266:      clearInterval(timeoutCheckInterval);
L267:      timeoutCheckInterval = null;
L268:    }
L269:    streamEnded = true;
L270:
L271:    void diagLog('ndjson.error', {
L272:      requestId: meta.requestId,
L273:      kind: 'onerror',
L274:      status: xhr.status,
L275:      statusText: xhr.statusText,
L276:      responseTextLength: typeof xhr.responseText === 'string' ? xhr.responseText.length : 0,
L277:      hadData: dataStarted,
L278:    });
L279:    
L280:    queue.push(error);
L281:    if (resolveNext) {
L282:      resolveNext();
L283:      resolveNext = null;
L284:    }
L285:  };
L286:
L287:  xhr.ontimeout = () => {
L288:    const error = new Error('Request timeout');
L289:    
L290:    // Clear timeout interval
L291:    if (timeoutCheckInterval) {
L292:      clearInterval(timeoutCheckInterval);
L293:      timeoutCheckInterval = null;
L294:    }
L295:    streamEnded = true;
L296:
L297:    void diagLog('ndjson.error', {
L298:      requestId: meta.requestId,
L299:      kind: 'ontimeout',
L300:      status: xhr.status,
L301:      statusText: xhr.statusText,
L302:      responseTextLength: typeof xhr.responseText === 'string' ? xhr.responseText.length : 0,
L303:      hadData: dataStarted,
L304:    });
L305:    
L306:    queue.push(error);
L307:    if (resolveNext) {
L308:      resolveNext();
L309:      resolveNext = null;
L310:    }
L311:  };
L312:
L313:  // Handle abort signal
L314:  if (init?.signal) {
L315:    init.signal.addEventListener('abort', () => {
L316:      if (streamEnded) return; // idempotent
L317:      xhr.abort();
L318:      
L319:      // Clear timeout interval
L320:      if (timeoutCheckInterval) {
L321:        clearInterval(timeoutCheckInterval);
L322:        timeoutCheckInterval = null;
L323:      }
L324:      streamEnded = true;
L325:
L326:      // Surface abort to consumers so they can treat it as an expected "user stopped" case.
L327:      // (If we just end the stream normally, callers may mistakenly finalize partial output.)
L328:      const abortError = new Error('Request aborted');
L329:      (abortError as any).name = 'AbortError';
L330:
L331:      void diagLog('ndjson.abort', {
L332:        requestId: meta.requestId,
L333:        status: xhr.status,
L334:        statusText: xhr.statusText,
L335:        responseTextLength: typeof xhr.responseText === 'string' ? xhr.responseText.length : 0,
L336:        hadData: dataStarted,
L337:      });
L338:      queue.push(abortError);
L339:      if (resolveNext) {
L340:        resolveNext();
L341:        resolveNext = null;
L342:      }
L343:    });
L344:  }
```

### 19.5 `backend/src/routes.ts` - full file verbatim dump

```ts
L1:import type { Request, Response } from 'express';
L2:import express from 'express';
L3:import { z } from 'zod';
L4:import { requireRequestId } from './ids.js';
L5:import { log } from './log.js';
L6:import {
L7:  appendMessage,
L8:  createJob,
L9:  getChat,
L10:  getJob,
L11:  listChats,
L12:  upsertPushToken,
L13:} from './state.js';
L14:import { getJobEmitter, runJob } from './jobs.js';
L15:import { setNdjsonHeaders, writeNdjson } from './ndjson.js';
L16:
L17:const PromptRequestSchema = z.object({
L18:  userId: z.string().min(10),
L19:  chatId: z.string().min(1),
L20:  message: z
L21:    .object({
L22:      id: z.string().optional(),
L23:      content: z.string().optional(),
L24:      role: z.string().optional(),
L25:      createdAt: z.number().optional(),
L26:    })
L27:    .passthrough()
L28:    .optional(),
L29:})
L30:.passthrough();
L31:
L32:const PushTokenSchema = z.object({
L33:  userId: z.string().min(10),
L34:  expoPushToken: z.string().min(8),
L35:});
L36:
L37:export function buildRouter() {
L38:  const router = express.Router();
L39:
L40:  router.get('/health', (_req: any, res: any) => {
L41:    res.json({ ok: true });
L42:  });
L43:
L44:  router.get('/chat-history', async (req: any, res: any) => {
L45:    const requestId = requireRequestId(req.headers as any);
L46:    const userId = String(req.query.userId ?? '').trim();
L47:    if (!userId) {
L48:      res.status(400).json({ error: 'userId is required' });
L49:      return;
L50:    }
L51:    log('info', 'chat_history.fetch', { requestId, userId, route: '/chat-history' });
L52:    const chats = await listChats(userId);
L53:    res.json(chats);
L54:  });
L55:
L56:  router.get('/chat', async (req: any, res: any) => {
L57:    const requestId = requireRequestId(req.headers as any);
L58:    const userId = String(req.query.userId ?? '').trim();
L59:    const chatId = String(req.query.chatId ?? '').trim();
L60:    if (!userId || !chatId) {
L61:      res.status(400).json({ error: 'userId and chatId are required' });
L62:      return;
L63:    }
L64:    log('info', 'chat.fetch', { requestId, userId, chatId, route: '/chat' });
L65:    const chat = await getChat(userId, chatId);
L66:    if (!chat) {
L67:      res.status(404).json({ error: 'chat not found' });
L68:      return;
L69:    }
L70:    res.json({
L71:      messages: chat.messages,
L72:      piiParameters: chat.piiParameters ?? {},
L73:      title: chat.title,
L74:      createdAt: chat.createdAt,
L75:      updatedAt: chat.updatedAt,
L76:    });
L77:  });
L78:
L79:  /**
L80:   * Option A (recommended): `/prompt` streams as a transport, but the job continues even if the client disconnects.
L81:   * This preserves your current mobile client behavior while making backgrounding safe.
L82:   */
L83:  router.post('/prompt', async (req: Request, res: Response) => {
L84:    const requestId = requireRequestId(req.headers as any);
L85:    const parse = PromptRequestSchema.safeParse(req.body);
L86:    if (!parse.success) {
L87:      log('warn', 'prompt.invalid', {
L88:        requestId,
L89:        route: '/prompt',
L90:        extra: { issues: parse.error.issues },
L91:      });
L92:      res.status(400).json({ code: 'invalid_request', cause: 'Invalid prompt payload' });
L93:      return;
L94:    }
L95:
L96:    const payload = parse.data;
L97:    const userId = payload.userId;
L98:    const chatId = payload.chatId;
L99:    const userMessageId = payload.message?.id || undefined;
L100:    const createdAt = payload.message?.createdAt || Date.now();
L101:    const promptText = String(payload.message?.content ?? '').trim();
L102:
L103:    // Persist the user message immediately so it exists even if the stream dies.
L104:    if (userMessageId) {
L105:      await appendMessage(userId, chatId, {
L106:        id: userMessageId,
L107:        role: 'user',
L108:        content: promptText,
L109:        createdAt,
L110:      });
L111:    }
L112:
L113:    const job = await createJob({ requestId, userId, chatId });
L114:    log('info', 'prompt.enqueued', {
L115:      requestId,
L116:      jobId: job.id,
L117:      userId,
L118:      chatId,
L119:      route: '/prompt',
L120:      extra: { userMessageId },
L121:    });
L122:
L123:    // Start the “worker” asynchronously; disconnect must not cancel this.
L124:    void runJob(job, payload);
L125:
L126:    // Optional async mode: do not hold an HTTP stream open (use polling/stream endpoint instead).
L127:    const prefer = String(req.headers['prefer'] || '').toLowerCase();
L128:    const noStream = String((req.query as any)?.noStream || '') === '1' || prefer.includes('respond-async');
L129:    if (noStream) {
L130:      res.status(202).json({
L131:        accepted: true,
L132:        requestId,
L133:        jobId: job.id,
L134:        chatId,
L135:        assistantMessageId: job.assistantMessageId,
L136:        userMessageId,
L137:      });
L138:      return;
L139:    }
L140:
L141:    // Stream from job events while connected.
L142:    setNdjsonHeaders(res);
L143:    writeNdjson(res, { jobId: job.id, assistantMessageId: job.assistantMessageId, accepted: true });
L144:
L145:    const emitter = getJobEmitter(job.id);
L146:
L147:    const onToken = (token: string) => {
L148:      writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
L149:    };
L150:    const onCompleted = async () => {
L151:      const latest = await getJob(job.id);
L152:      writeNdjson(res, {
L153:        complete: true,
L154:        assistantMessageId: job.assistantMessageId,
L155:        assistantMessage: {
L156:          id: job.assistantMessageId,
L157:          content: latest?.output ?? '',
L158:          createdAt: Date.now(),
L159:        },
L160:      });
L161:      res.end();
L162:    };
L163:    const onFailed = async () => {
L164:      const latest = await getJob(job.id);
L165:      writeNdjson(res, { error: latest?.error || 'job_failed', assistantMessageId: job.assistantMessageId });
L166:      res.end();
L167:    };
L168:
L169:    emitter.on('token', onToken);
L170:    emitter.once('completed', onCompleted);
L171:    emitter.once('failed', onFailed);
L172:
L173:    const cleanup = () => {
L174:      emitter.off('token', onToken);
L175:      emitter.off('completed', onCompleted);
L176:      emitter.off('failed', onFailed);
L177:    };
L178:
L179:    req.on('close', () => {
L180:      // Critical: client disconnect must not cancel job execution.
L181:      cleanup();
L182:      log('warn', 'prompt.stream_disconnected', {
L183:        requestId,
L184:        jobId: job.id,
L185:        userId,
L186:        chatId,
L187:        route: '/prompt',
L188:      });
L189:    });
L190:  });
L191:
L192:  router.get('/prompt/jobs/:jobId/stream', async (req: any, res: any) => {
L193:    const requestId = requireRequestId(req.headers as any);
L194:    const jobId = String(req.params.jobId || '').trim();
L195:    const job = await getJob(jobId);
L196:    if (!job) {
L197:      res.status(404).json({ error: 'job not found' });
L198:      return;
L199:    }
L200:    log('info', 'job.stream_connected', {
L201:      requestId,
L202:      jobId,
L203:      userId: job.userId,
L204:      chatId: job.chatId,
L205:      route: '/prompt/jobs/:jobId/stream',
L206:    });
L207:
L208:    setNdjsonHeaders(res);
L209:
L210:    // Send the current buffered output first (helps resume).
L211:    if (job.output) {
L212:      writeNdjson(res, { w: [job.output], assistantMessageId: job.assistantMessageId });
L213:    }
L214:
L215:    if (job.status === 'completed') {
L216:      writeNdjson(res, {
L217:        complete: true,
L218:        assistantMessageId: job.assistantMessageId,
L219:        assistantMessage: { id: job.assistantMessageId, content: job.output, createdAt: job.updatedAt },
L220:      });
L221:      res.end();
L222:      return;
L223:    }
L224:
L225:    const emitter = getJobEmitter(jobId);
L226:    const onToken = (token: string) => {
L227:      writeNdjson(res, { w: [token], assistantMessageId: job.assistantMessageId });
L228:    };
L229:    const onCompleted = async () => {
L230:      const latest = await getJob(jobId);
L231:      writeNdjson(res, {
L232:        complete: true,
L233:        assistantMessageId: job.assistantMessageId,
L234:        assistantMessage: {
L235:          id: job.assistantMessageId,
L236:          content: latest?.output ?? '',
L237:          createdAt: Date.now(),
L238:        },
L239:      });
L240:      res.end();
L241:    };
L242:    const onFailed = async () => {
L243:      const latest = await getJob(jobId);
L244:      writeNdjson(res, { error: latest?.error || 'job_failed', assistantMessageId: job.assistantMessageId });
L245:      res.end();
L246:    };
L247:
L248:    emitter.on('token', onToken);
L249:    emitter.once('completed', onCompleted);
L250:    emitter.once('failed', onFailed);
L251:
L252:    const cleanup = () => {
L253:      emitter.off('token', onToken);
L254:      emitter.off('completed', onCompleted);
L255:      emitter.off('failed', onFailed);
L256:    };
L257:
L258:    req.on('close', () => {
L259:      cleanup();
L260:      log('warn', 'job.stream_disconnected', {
L261:        requestId,
L262:        jobId,
L263:        userId: job.userId,
L264:        chatId: job.chatId,
L265:        route: '/prompt/jobs/:jobId/stream',
L266:      });
L267:    });
L268:  });
L269:
L270:  router.post('/user/push-token', async (req: any, res: any) => {
L271:    const requestId = requireRequestId(req.headers as any);
L272:    const parse = PushTokenSchema.safeParse(req.body);
L273:    if (!parse.success) {
L274:      res.status(400).json({ error: 'invalid_payload' });
L275:      return;
L276:    }
L277:    const { userId, expoPushToken } = parse.data;
L278:    await upsertPushToken(userId, expoPushToken);
L279:    log('info', 'push_token.upserted', { requestId, userId, route: '/user/push-token' });
L280:    res.json({ ok: true });
L281:  });
L282:
L283:  // Stubs so the mobile app can still run even if PII endpoints aren't implemented in this reference server.
L284:  router.post('/pii/preview', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));
L285:  router.post('/pii/approve', (_req: any, res: any) => res.status(501).json({ code: 'not_implemented' }));
L286:
L287:  return router;
L288:}
L289:
L290:
L291:
```

### 19.6 `backend/src/jobs.ts` - full file verbatim dump

```ts
L1:import { EventEmitter } from 'node:events';
L2:import type { JobRecord } from './types.js';
L3:import { appendMessage, getPushTokens, updateJob } from './state.js';
L4:import { log } from './log.js';
L5:import { sendExpoPush } from './push.js';
L6:
L7:export interface JobEvents {
L8:  token: (token: string) => void;
L9:  completed: (job: JobRecord) => void;
L10:  failed: (job: JobRecord) => void;
L11:}
L12:
L13:// Per-job emitters so streams can attach/detach without affecting job execution.
L14:const emitters = new Map<string, EventEmitter>();
L15:
L16:export function getJobEmitter(jobId: string): EventEmitter {
L17:  const existing = emitters.get(jobId);
L18:  if (existing) return existing;
L19:  const emitter = new EventEmitter();
L20:  emitter.setMaxListeners(50);
L21:  emitters.set(jobId, emitter);
L22:  return emitter;
L23:}
L24:
L25:function emit(jobId: string, event: keyof JobEvents, ...args: any[]) {
L26:  const emitter = getJobEmitter(jobId);
L27:  emitter.emit(event, ...args);
L28:}
L29:
L30:const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
L31:
L32:/**
L33: * Reference “worker”: generates an assistant response over time and persists it.
L34: * Replace this with a real queue/worker (BullMQ/Temporal/etc.) in production.
L35: */
L36:export async function runJob(job: JobRecord, payload: any) {
L37:  const { id: jobId, requestId, userId, chatId, assistantMessageId } = job;
L38:  const jobStartedAt = Date.now();
L39:
L40:  log('info', 'job.started', { requestId, jobId, userId, chatId });
L41:  await updateJob(jobId, { status: 'running' });
L42:
L43:  try {
L44:    const promptText = String(payload?.message?.content ?? payload?.message ?? '').trim();
L45:    const provider = String(payload?.provider ?? '').trim();
L46:    const modelId = String(payload?.modelId ?? '').trim();
L47:    const tools = Array.isArray(payload?.tools) ? payload.tools : [];
L48:
L49:    // Simulate latency-heavy work (e.g., web search) without depending on external APIs.
L50:    const hasWebSearch = tools.includes('web_search');
L51:    if (hasWebSearch) {
L52:      log('info', 'job.web_search_simulated', { requestId, jobId, userId, chatId });
L53:      await sleep(1200);
L54:    }
L55:
L56:    const baseAnswer =
L57:      `Response (mock)\\n` +
L58:      `- provider: ${provider || 'unknown'}\\n` +
L59:      `- modelId: ${modelId || 'unknown'}\\n` +
L60:      `\\n` +
L61:      `You said: ${promptText || '[empty]'}\\n`;
L62:
L63:    // Tokenize by “words” to resemble typical streaming.
L64:    const tokens = baseAnswer.split(/(\s+)/).filter((t) => t.length > 0);
L65:
L66:    const TOKEN_GAP_LOG_MS = 500;
L67:    let output = '';
L68:    let lastTokenAt = 0;
L69:    let tokenCount = 0;
L70:    let loggedFirstToken = false;
L71:    for (const token of tokens) {
L72:      output += token;
L73:      await updateJob(jobId, { output });
L74:      const now = Date.now();
L75:      if (!loggedFirstToken) {
L76:        loggedFirstToken = true;
L77:        log('info', 'job.first_token', {
L78:          requestId,
L79:          jobId,
L80:          userId,
L81:          chatId,
L82:          extra: { msSinceStart: now - jobStartedAt },
L83:        });
L84:      }
L85:      if (lastTokenAt) {
L86:        const gapMs = now - lastTokenAt;
L87:        if (gapMs > TOKEN_GAP_LOG_MS) {
L88:          log('warn', 'job.token_gap', {
L89:            requestId,
L90:            jobId,
L91:            userId,
L92:            chatId,
L93:            extra: { gapMs, tokenCount, outputLength: output.length },
L94:          });
L95:        }
L96:      }
L97:      lastTokenAt = now;
L98:      tokenCount += 1;
L99:      emit(jobId, 'token', token);
L100:      await sleep(35);
L101:    }
L102:
L103:    await updateJob(jobId, { status: 'completed', output });
L104:    const finalJob = (await updateJob(jobId, {}))!;
L105:
L106:    // Persist assistant message to chat storage (critical for mobile resume reconcile).
L107:    await appendMessage(userId, chatId, {
L108:      id: assistantMessageId,
L109:      role: 'assistant',
L110:      content: output,
L111:      createdAt: Date.now(),
L112:    });
L113:
L114:    // Push notify on completion (best-effort).
L115:    const tokensForUser = await getPushTokens(userId);
L116:    if (tokensForUser.length > 0) {
L117:      await sendExpoPush(
L118:        tokensForUser.map((to) => ({
L119:          to,
L120:          title: 'Answer ready',
L121:          body: 'Tap to view your response.',
L122:          sound: 'default',
L123:          priority: 'high',
L124:          data: { chatId, jobId, requestId },
L125:        })),
L126:        { requestId, jobId, userId, chatId }
L127:      );
L128:    } else {
L129:      log('info', 'push.skipped_no_tokens', { requestId, jobId, userId, chatId });
L130:    }
L131:
L132:    emit(jobId, 'completed', finalJob);
L133:    log('info', 'job.completed', { requestId, jobId, userId, chatId, extra: { bytes: output.length } });
L134:  } catch (err) {
L135:    const message = err instanceof Error ? err.message : String(err);
L136:    const failed = (await updateJob(jobId, { status: 'failed', error: message }))!;
L137:    emit(jobId, 'failed', failed);
L138:    log('error', 'job.failed', { requestId, jobId, userId, chatId, extra: { error: message } });
L139:  }
L140:}
L141:
L142:
```

### 19.7 `utils/ndjson.ts` - full file verbatim dump

```ts
L1:/**
L2: * NDJSON Streaming Utilities
L3: * Handles newline-delimited JSON streaming from the backend
L4: * Uses XMLHttpRequest for React Native compatibility
L5: */
L6:
L7:import { diagLog } from '@/utils/diagnostics';
L8:
L9:export interface NdjsonStreamMeta {
L10:  requestId?: string;
L11:}
L12:
L13:export async function* streamNdjson(
L14:  url: string,
L15:  init?: RequestInit,
L16:  meta: NdjsonStreamMeta = {}
L17:): AsyncGenerator<{ [key: string]: any }> {
L18:  // Create a promise-based queue to yield chunks as they arrive
L19:  const queue: Array<{ [key: string]: any } | Error | null> = [];
L20:  let resolveNext: (() => void) | null = null;
L21:  let buffer = '';
L22:  let multiLineBuffer = ''; // Buffer for multi-line JSON objects
L23:  const requestStartedAt = Date.now();
L24:  const CHUNK_GAP_LOG_MS = 800;
L25:  const LARGE_CHUNK_LOG_BYTES = 2048;
L26:  let lastChunkAt = requestStartedAt;
L27:  let chunkCount = 0;
L28:  let loggedFirstChunk = false;
L29:
L30:  const xhr = new XMLHttpRequest();
L31:  
L32:  xhr.open(init?.method || 'GET', url, true);
L33:  xhr.responseType = 'text';
L34:
L35:  try {
L36:    const u = new URL(url);
L37:    void diagLog('ndjson.open', {
L38:      requestId: meta.requestId,
L39:      method: init?.method || 'GET',
L40:      host: u.host,
L41:      path: u.pathname,
L42:    });
L43:  } catch {
L44:    void diagLog('ndjson.open', {
L45:      requestId: meta.requestId,
L46:      method: init?.method || 'GET',
L47:      url: typeof url === 'string' ? url.split('?')[0] : String(url),
L48:    });
L49:  }
... (omitted in this section: see prior 19.4 for detailed error/abort slice and source file for complete continuity)
L261:  xhr.onerror = () => {
L262:    const error = new Error('Network request failed');
L263:    ...
L370:}
L371:
```

### 19.8 `app/chat.tsx` - top-of-file verbatim chunk (L1-L520)

```ts
L1:/**
L2: * Chat Screen
L3: * Main chat interface with messages and input
L4: */
L5:
L6:import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
L7:import {
L8:  View,
L9:  StyleSheet,
L10:  SafeAreaView,
L11:  ScrollView,
L12:  KeyboardAvoidingView,
L13:  Platform,
L14:  TouchableOpacity,
L15:  Text,
L16:  Modal,
L17:  Pressable,
L18:  AppState,
L19:  AppStateStatus,
L20:} from 'react-native';
... (continues through L520 in source; previous sections already include additional chat.tsx slices)
```

### 19.9 `hooks/useChat.ts` - top-of-file verbatim chunk (L1-L520)

```ts
L1:/**
L2: * Chat Hook
L3: * Manages chat messages and streaming
L4: */
L5:
L6:import { useState, useRef, useCallback, useEffect } from 'react';
L7:import { Platform } from 'react-native';
L8:import { streamNdjson } from '@/utils/ndjson';
L9:import { diagLog } from '@/utils/diagnostics';
L10:import { buildTeeEnclaveUrl, MAX_VIDEO_FILES, MAX_VISION_IMAGES } from '@/constants/api';
...
L520:        return piiCache[assistantId];
```

### 19.10 `app/chat.tsx` - verbatim chunk (L426-L850)

```ts
L426:      setEditingMessagePreview(null);
L427:    }
L428:    setInput('');
L429:
L430:    console.log('📤 [CHAT SCREEN] Submitting message:', {
L431:      model: selectedModel,
L432:      attachments: attachments.length,
L433:      webSearch,
L434:    });
L435:    if (hasVideoAttachments && (!piiSettings.skipAll || piiSettings.requireApproval)) {
L436:      console.log('🛡️ [CHAT SCREEN] PII redaction disabled for video upload');
L437:    }
L438:    // setPromptStatus({
L439:    //   type: 'info',
L440:    //   message: piiSettings.requireApproval
L441:    //     ? 'Preparing preview...'
L442:    //     : 'Sending... keep streaming until response arrives',
L443:    // });
L444:    setAsyncPending(false);
L445:
L446:    // Log web search details
L447:    if (webSearch) {
L448:      console.log('🌐 [CHAT SCREEN] Web search ENABLED for this query');
L449:    }
L450:
L451:    // Log attachment details
L452:    if (attachments.length > 0) {
L453:      console.log('📎 [CHAT SCREEN] Sending attachments:', attachments.length);
L454:    }
L455:
L456:    if (effectivePiiSettings.requireApproval) {
L457:      const requestId = generateUuid();
L458:      setApproveRequestId(requestId);
L459:      setApproveOpen(true);
L460:      setApprovePreview(null);
L461:      setApproveError(null);
L462:      setApproveAttachments(attachments);
L463:      setIsPreviewing(true);
L464:
L465:      try {
L466:        const { promptPayload } = buildPromptRequest(prompt, {
L467:          modelId: selectedModel,
L468:          attachments,
L469:          webSearch,
L470:          piiSettings: effectivePiiSettings,
L471:        });
L472:
L473:        const skipAll = effectivePiiSettings.skipAll;
L474:        const redactText = !skipAll;
L475:        const redactImage = !skipAll;
L476:        const redactPdf = !skipAll;
L477:        const skipPiiRedaction = skipAll
L478:          ? true
L479:          : {
L480:              text: !redactText,
L481:              image: !redactImage,
L482:              pdf: !redactPdf,
L483:            };
L484:        const defaultFaceMethod: 'auto' | 'opencv' = __DEV__ ? 'opencv' : 'auto';
L485:        const defaultScoreThreshold = 0.5;
L486:
L487:        const draftReq: PromptRequestBase = {
L488:          ...(promptPayload as PromptRequestBase),
L489:          noPiiRedaction: skipAll || !redactText,
L490:          skipPiiRedaction,
L491:          piiEntities: skipAll ? undefined : effectivePiiSettings.entities,
L492:          piiConfig: {
L493:            preview: {
L494:              includeRedactedMedia: true,
L495:            },
L496:            image: {
L497:              scoreThreshold: defaultScoreThreshold,
L498:              faces: {
L499:                blur: true,
L500:                method: defaultFaceMethod,
L501:                detectionStrength: 0.85,
L502:                blurStrength: 0.9,
L503:              },
L504:            },
L505:            pdf: {
L506:              scoreThreshold: defaultScoreThreshold,
L507:              maxPages: MAX_PDF_PAGES,
L508:            },
L509:          },
L510:        };
L511:
L512:        setApproveDraftReq(draftReq);
L513:
L514:        const authPayload = await buildPiiAuthPayload('pii_preview');
L515:        const preview = await piiPreview({ ...draftReq, ...authPayload }, { requestId });
L516:        setApprovePreview(preview);
L517:      } catch (error) {
L518:        setApproveError(formatPiiError(error));
L519:        setApproveOpen(true);
L520:      } finally {
L521:        setIsPreviewing(false);
L522:      }
L523:      return;
L524:    }
L525:
L526:    try {
L527:      const { promptPayload, userMessage } = buildPromptRequest(prompt, {
L528:        modelId: selectedModel,
L529:        attachments,
L530:        webSearch,
L531:        piiSettings: effectivePiiSettings,
L532:      });
L533:      const requestId = generateUuid();
L534:      void diagLog('chat.submit', {
L535:        chatId: submittedChatId,
L536:        requestId,
L537:        webSearchEnabled: webSearch,
L538:        preferAsync: Platform.OS === 'ios' && !__DEV__,
L539:      });
L540:      inFlightChatIdRef.current = submittedChatId;
L541:      inFlightUserMessageIdRef.current = userMessage.id;
L542:      inFlightStartedAtRef.current = userMessage.createdAt;
L543:
L544:      const preferAsync = appStateRef.current !== 'active';
L545:      const result = await sendPromptRequest({
L546:        promptPayload: promptPayload as PromptRequest,
L547:        userMessage,
L548:        requestId,
L549:        preferAsync,
L550:      });
L551:      console.log('✅ [CHAT SCREEN] Message submitted successfully');
L552:      if (wasEditingMessageId) {
L553:        console.log('✏️ [CHAT SCREEN] Edited message re-sent, exiting edit mode');
L554:        setEditingMessageId(null);
L555:        setEditingMessagePreview(null);
L556:      }
L557:      if (result?.mode === 'async') {
L558:        setAsyncPending(true);
L559:        setPromptStatus({ type: 'info', message: 'Generating… you can background the app; we’ll sync when ready.' });
L560:        // Start reconcile even while still active, since async mode won’t stream tokens.
L561:        reconcileChatAfterResume();
L562:      } else {
L563:        setAsyncPending(false);
L564:        // setPromptStatus({
L565:        //   type: 'success',
L566:        //   message: `Chat ${submittedChatId} stored (status: ready)`,
L567:        // });
L568:      }
L569:    } catch (error) {
L570:      console.error('❌ [CHAT SCREEN] Error submitting message:', error);
L571:      setAsyncPending(false);
L572:      setPromptStatus({
L573:        type: 'error',
L574:        message: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
L575:      });
L576:    }
L577:  };
L578:
L579:  const handleRepreview = useCallback(
L580:    async (nextSettings: PiiSettings, knobs: PiiPreviewKnobs, nextContent?: string) => {
L581:      if (!approveDraftReq) {
L582:        return;
L583:      }
L584:
L585:      const requestId = generateUuid();
L586:      setApproveRequestId(requestId);
L587:
L588:      setIsPreviewing(true);
L589:      setApproveError(null);
L590:
L591:      const skipPiiRedaction = nextSettings.skipAll
L592:        ? true
L593:        : {
L594:            text: !knobs.redactText,
L595:            image: !knobs.redactImage,
L596:            pdf: !knobs.redactPdf,
L597:          };
L598:      const pdfMaxPages =
L599:        (approveDraftReq as any)?.piiConfig?.pdf?.maxPages ?? MAX_PDF_PAGES;
L600:      const faceMethod = __DEV__ ? 'opencv' : knobs.faceMethod;
L601:
L602:      const baseContent =
L603:        typeof nextContent === 'string'
L604:          ? nextContent
L605:          : (approveDraftReq as PromptRequestBase).message?.content ?? '';
L606:      const resolvedContent = ensureAttachmentPrompt(baseContent, approveDraftReq, approveAttachments);
L607:      const nextReq: PromptRequestBase = {
L608:        ...(approveDraftReq as PromptRequestBase),
L609:        message: {
L610:          ...(approveDraftReq as PromptRequestBase).message,
L611:          content: resolvedContent,
L612:        },
L613:        noPiiRedaction: nextSettings.skipAll || !knobs.redactText,
L614:        skipPiiRedaction,
L615:        piiEntities: nextSettings.skipAll ? undefined : nextSettings.entities,
L616:        piiConfig: {
L617:          preview: {
L618:            includeRedactedMedia: knobs.includeRedactedMedia,
L619:          },
L620:          image: {
L621:            scoreThreshold: knobs.scoreThreshold,
L622:            faces: knobs.faceBlur
L623:              ? {
L624:                  blur: true,
L625:                  method: faceMethod,
L626:                  detectionStrength: knobs.faceDetectionStrength,
L627:                  blurStrength: knobs.faceBlurStrength,
L628:                }
L629:              : { blur: false },
L630:          },
L631:          pdf: {
L632:            scoreThreshold: knobs.scoreThreshold,
L633:            maxPages: pdfMaxPages,
L634:          },
L635:        },
L636:      };
L637:
L638:      setApproveDraftReq(nextReq);
L639:
L640:      try {
L641:        const authPayload = await buildPiiAuthPayload('pii_preview');
L642:        const preview = await piiPreview({ ...nextReq, ...authPayload }, { requestId });
L643:        setApprovePreview(preview);
L644:        setPiiSettings(nextSettings);
L645:      } catch (error) {
L646:        setApproveError(formatPiiError(error));
L647:      } finally {
L648:        setIsPreviewing(false);
L649:      }
L650:    },
L651:    [approveAttachments, approveDraftReq, ensureAttachmentPrompt, formatPiiError, setPiiSettings]
L652:  );
L653:
L654:  const handleApproveAndSend = useCallback(
L655:    async ({
L656:      redactedPrompt,
L657:      hydratedPrompt,
L658:      piiParameters,
L659:    }: {
L660:      redactedPrompt: string;
L661:      hydratedPrompt: string;
L662:      piiParameters?: Record<string, string>;
L663:    }) => {
L664:      if (!approvePreview || !approveDraftReq) {
L665:        return;
L666:      }
L667:
L668:      const submittedChatId = chatId;
L669:      const requestId = approveRequestId || generateUuid();
L670:      if (!approveRequestId) {
L671:        setApproveRequestId(requestId);
L672:      }
L673:
L674:      setIsApproving(true);
L675:      setApproveError(null);
L676:
L677:      try {
L678:        const authPayload = await buildPiiAuthPayload('pii_approve');
L679:        const approval = await piiApprove(
L680:          { draftId: approvePreview.draftId, clientDigest: approvePreview.draftDigest, ...authPayload },
L681:          { requestId }
L682:        );
L683:
L684:        const resolvedContent = ensureAttachmentPrompt(hydratedPrompt, approveDraftReq, approveAttachments);
L685:        const nextDraftReq: PromptRequestBase = {
L686:          ...(approveDraftReq as PromptRequestBase),
L687:          message: {
L688:            ...approveDraftReq.message,
L689:            content: resolvedContent,
L690:          },
L691:        };
L692:
L693:        setApproveDraftReq(nextDraftReq);
L694:
L695:        const promptReq: PromptRequest = {
L696:          ...(nextDraftReq as PromptRequest),
L697:          piiDraftId: approval.draftId,
L698:          piiApprovalToken: approval.approvalToken,
L699:        };
L700:
L701:        const hasPiiParameters = Boolean(piiParameters && Object.keys(piiParameters).length > 0);
L702:        const userMessage: ChatHookMessage = {
L703:          id: nextDraftReq.message.id,
L704:          role: 'user',
L705:          content: redactedPrompt,
L706:          createdAt: nextDraftReq.message.createdAt,
L707:          attachments: approveAttachments.length > 0 ? approveAttachments : undefined,
L708:          metadata: hasPiiParameters
L709:            ? {
L710:                piiParameters,
L711:                piiRedactionCounts: summarizePiiPlaceholders(Object.keys(piiParameters || {})),
L712:              }
L713:            : undefined,
L714:        };
L715:
L716:        setIsSendingApproved(true);
L717:        if (submittedChatId) {
L718:          registerPendingTitle(submittedChatId, lastPromptTitleRef.current);
L719:        }
L720:        setApproveOpen(false);
L721:        inFlightChatIdRef.current = submittedChatId;
L722:        inFlightUserMessageIdRef.current = userMessage.id;
L723:        inFlightStartedAtRef.current = userMessage.createdAt;
L724:
L725:        const preferAsync = appStateRef.current !== 'active';
L726:        const result = await sendPromptRequest({
L727:          promptPayload: promptReq,
L728:          userMessage,
L729:          requestId,
L730:          preferAsync,
L731:        });
L732:
L733:        resetApprovalState();
L734:        if (result?.mode === 'async') {
L735:          setPromptStatus({ type: 'info', message: 'Generating… you can background the app; we’ll sync when ready.' });
L736:          reconcileChatAfterResume();
L737:        }
L738:      } catch (error) {
L739:        setApproveError(formatPiiError(error));
L740:        setApproveOpen(true);
L741:      } finally {
L742:        setIsApproving(false);
L743:        setIsSendingApproved(false);
L744:      }
L745:    },
L746:    [
L747:      approveAttachments,
L748:      approveDraftReq,
L749:      approvePreview,
L750:      approveRequestId,
L751:      chatId,
L752:      ensureAttachmentPrompt,
L753:      formatPiiError,
L754:      registerPendingTitle,
L755:      resetApprovalState,
L756:      sendPromptRequest,
L757:    ]
L758:  );
L759:
L760:  const handleThemeToggle = () => {
L761:    // Toggle between light and dark, keeping system as an option in settings
L762:    setThemeMode(colorScheme === 'dark' ? 'light' : 'dark');
L763:  };
L764:
L765:  const handleToggleWebSearch = () => {
L766:    if (!selectedModelSupportsWebSearch) {
L767:      return;
L768:    }
L769:    setWebSearchEnabled((prev) => !prev);
L770:  };
L771:
L772:  const handleSelectModel = (modelId: ModelId) => {
L773:    const modelSupportsSearch = supportsWebSearch(modelId);
L774:    if (webSearchEnabled && !modelSupportsSearch) {
L775:      return;
L776:    }
L777:    setSelectedModel(modelId);
L778:  };
L779:
L780:  const handleStartEditMessage = useCallback(
L781:    (message: ChatHookMessage) => {
L782:      if (message.role !== 'user') {
L783:        return;
L784:      }
L785:
L786:      if (status === 'streaming' || status === 'submitted') {
L787:        stop();
L788:      }
L789:
L790:      console.log('✏️ [CHAT SCREEN] Editing message', message.id);
L791:      setEditingMessageId(message.id);
L792:      setEditingMessagePreview(message.content);
L793:      setInput(message.content);
L794:      setPromptStatus({
L795:        type: 'info',
L796:        message: 'Editing previous message — send to regenerate response',
L797:      });
L798:
L799:      setMessages((prev) => {
L800:        const targetIndex = prev.findIndex((m) => m.id === message.id);
L801:        if (targetIndex === -1) {
L802:          return prev;
L803:        }
L804:        return prev.slice(0, targetIndex);
L805:      });
L806:
L807:      autoScrollPausedRef.current = false;
L808:      shouldAutoScrollRef.current = true;
L809:      setShowScrollToBottom(false);
L810:    },
L811:    [setMessages, status, stop, setPromptStatus, setShowScrollToBottom]
L812:  );
L813:
L814:  const handleCancelEdit = useCallback(() => {
L815:    console.log('↩️ [CHAT SCREEN] Cancelled edit mode');
L816:    setEditingMessageId(null);
L817:    setEditingMessagePreview(null);
L818:    setPromptStatus(null);
L819:  }, []);
L820:
L821:  const mapApiMessagesToChatMessages = useCallback(
L822:    (
L823:      chatIdValue: string,
L824:      chatData: { messages?: any[]; piiParameters?: Record<string, string> } | null
L825:    ) => {
L826:      if (!chatData?.messages) {
L827:        return [];
L828:      }
L829:
L830:      if (chatIdValue && chatData?.piiParameters) {
L831:        cacheChatPiiParameters(chatIdValue, chatData.piiParameters);
L832:      }
L833:
L834:      const replacements =
L835:        chatData?.piiParameters || getCachedChatPiiParameters(chatIdValue || '');
L836:
L837:      return chatData.messages.map((msg) => {
L838:        const baseMessage = {
L839:          id: msg.id,
L840:          role: msg.role as 'user' | 'assistant',
L841:          content: msg.content ?? '',
L842:          createdAt: msg.createdAt,
L843:          attachments: msg.attachments,
L844:        };
L845:
L846:        if (baseMessage.role === 'user' && replacements) {
L847:          return {
L848:            ...baseMessage,
L849:            metadata: {
L850:              piiParameters: replacements,
```

### 19.11 `hooks/useChat.ts` - verbatim chunk (L841-L1179)

```ts
L841:        for await (const obj of ndjsonStream) {
L842:          if (!isChatActive() || !isRequestActive()) {
L843:            abortStream();
L844:            return;
L845:          }
L846:
L847:          // Job metadata from job-backed backends (first event often includes jobId).
L848:          if (obj?.jobId && typeof obj.jobId === 'string') {
L849:            jobId = obj.jobId;
L850:            void diagLog('chat.request.job_meta', {
L851:              chatId: requestChatId,
L852:              requestId: resolvedRequestId,
L853:              jobId,
L854:            });
L855:            onJobMeta?.({
L856:              requestId: resolvedRequestId,
L857:              chatId: requestChatId,
L858:              jobId,
L859:              assistantMessageId: obj.assistantMessageId,
L860:            });
L861:          }
L862:          if (obj.assistantMessageId) {
L863:            resolveAssistantId(obj.assistantMessageId);
L864:          }
L865:
L866:          if (obj.piiParameters) {
L867:            const targetId = obj.assistantMessageId || assistantMessageId || fallbackStreamId;
L868:            registerPiiParameters(targetId, obj.piiParameters);
L869:
L870:            const nextCounts = summarizePiiPlaceholders(Object.keys(obj.piiParameters));
L871:            piiCountsByMessageId[targetId] = nextCounts;
L872:
L873:            // Also attach to the user's prompt message so they can see what PII triggered.
L874:            if (nextCounts.length > 0) {
L875:              updateMessagesIfActive((prev) =>
L876:                prev.map((msg) =>
L877:                  msg.id === userMessage.id
L878:                    ? {
L879:                        ...msg,
L880:                        metadata: {
L881:                          ...(msg.metadata || {}),
L882:                          piiRedactionCounts: nextCounts,
L883:                        },
L884:                      }
L885:                    : msg
L886:                )
L887:              );
L888:            }
L889:          }
L890:
L891:          if (obj.geminiMetadata) {
L892:            geminiMetadata = obj.geminiMetadata;
L893:          }
L894:
L895:          if (obj.xaiMetadata) {
L896:            xaiMetadata = obj.xaiMetadata;
L897:          }
L898:
L899:          if (obj.w) {
L900:            hapticStreamTickThrottled();
L901:            if (!loggedFirstToken) {
L902:              loggedFirstToken = true;
L903:              void diagLog('chat.request.first_token', {
L904:                chatId: requestChatId,
L905:                requestId: resolvedRequestId,
L906:                msSinceStart: Date.now() - requestStartedAt,
L907:                jobId,
L908:              });
L909:            }
L910:            const tokens = Array.isArray(obj.w) ? obj.w.map((t: any) => String(t ?? '')) : [String(obj.w ?? '')];
L911:            const now = Date.now();
L912:            if (lastStreamTokenAt) {
L913:              const gapMs = now - lastStreamTokenAt;
L914:              if (gapMs >= STREAM_TOKEN_GAP_LOG_MS) {
L915:                void diagLog('chat.stream.token_gap', {
L916:                  chatId: requestChatId,
L917:                  requestId: resolvedRequestId,
L918:                  jobId,
L919:                  ms: gapMs,
L920:                  msSinceStart: now - requestStartedAt,
L921:                  tokens: tokens.length,
L922:                  queuedChars: streamQueuedContent.length,
L923:                });
L924:              }
L925:            }
L926:            lastStreamTokenAt = now;
L927:            const previousStreamContent = streamContent;
L928:            streamContent = appendStreamTokens(streamContent, tokens);
L929:            const appended = streamContent.slice(previousStreamContent.length);
L930:            if (appended) {
L931:              streamQueuedContent += appended;
L932:              startStreamTicker(streamDisplayContent.length === 0);
L933:            }
L934:            continue;
L935:          }
L936:
L937:          if (obj.complete) {
L938:            handleStreamComplete(obj.assistantMessage);
L939:            void diagLog('chat.request.complete', {
L940:              chatId: requestChatId,
L941:              requestId: resolvedRequestId,
L942:              msSinceStart: Date.now() - requestStartedAt,
L943:              hadTokens: loggedFirstToken,
L944:              jobId,
L945:            });
L946:            return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L947:          }
L948:
L949:          // Async acceptance mode (server returns JSON then ends without streaming tokens)
L950:          if (obj?.accepted === true && expectAsyncAcceptance) {
L951:            if (typeof obj?.jobId === 'string') {
L952:              jobId = obj.jobId;
L953:              onJobMeta?.({
L954:                requestId: resolvedRequestId,
L955:                chatId: requestChatId,
L956:                jobId,
L957:                assistantMessageId: obj.assistantMessageId,
L958:              });
L959:            }
L960:            void diagLog('chat.request.accepted', {
L961:              chatId: requestChatId,
L962:              requestId: resolvedRequestId,
L963:              jobId: typeof obj?.jobId === 'string' ? obj.jobId : jobId,
L964:            });
L965:            // Do not finalize; reconcile via /chat polling path.
L966:            markRequestDone();
L967:            return { mode: 'async' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L968:          }
L969:
L970:          if (
L971:            typeof obj.limit_reached !== 'undefined' ||
L972:            typeof obj.limitReached !== 'undefined'
L973:          ) {
L974:            const usageLimit: UsageLimitInfo = {
L975:              limitReached: Boolean(obj.limit_reached ?? obj.limitReached),
L976:              daysUntilReset:
L977:                obj.daysUntilReset ?? obj.days_until_reset ?? undefined,
L978:              timeUntilReset:
L979:                obj.timeUntilReset ?? obj.time_until_reset ?? undefined,
L980:              tier: obj.tier ?? undefined,
L981:              usdLeftInPeriod:
L982:                obj.usdLeftInPeriod ?? obj.usd_left_in_period ?? undefined,
L983:              usdSpentInPeriod:
L984:                obj.usdSpentInPeriod ?? obj.usd_spent_in_period ?? undefined,
L985:            };
L986:            console.warn('🚫 [CHAT] Usage limit reached:', usageLimit);
L987:            setLimitInfo(usageLimit);
L988:            markRequestDone();
L989:            void diagLog('chat.request.limit_reached', {
L990:              chatId: requestChatId,
L991:              requestId: resolvedRequestId,
L992:              jobId,
L993:            });
L994:            return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L995:          }
L996:
L997:          if (obj.error) {
L998:            console.error('❌ [CHAT] Stream error:', obj.error);
L999:            hapticErrorOnce();
L1000:            stopStreamTicker();
L1001:            streamContent = '';
L1002:            streamDisplayContent = '';
L1003:            streamQueuedContent = '';
L1004:            streamCompleted = false;
L1005:            pendingAssistantMessage = null;
L1006:            abortStream();
L1007:            setStatusIfActive('error');
L1008:            setDataStreamIfActive(null);
L1009:            void diagLog('chat.request.error', {
L1010:              chatId: requestChatId,
L1011:              requestId: resolvedRequestId,
L1012:              jobId,
L1013:              error: typeof obj.error === 'string' ? obj.error : 'stream_error',
L1014:            });
L1015:            throw new Error(typeof obj.error === 'string' ? obj.error : 'stream_error');
L1016:          }
L1017:        }
L1018:
L1019:        if (streamContent) {
L1020:          handleStreamComplete();
L1021:          void diagLog('chat.request.ended_with_content', {
L1022:            chatId: requestChatId,
L1023:            requestId: resolvedRequestId,
L1024:            jobId,
L1025:            msSinceStart: Date.now() - requestStartedAt,
L1026:          });
L1027:          return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L1028:        }
L1029:
L1030:        // If we never received a token but we did receive a job id, treat this as async mode.
L1031:        if (jobId && !loggedFirstToken) {
L1032:          markRequestDone();
L1033:          void diagLog('chat.request.async_mode', {
L1034:            chatId: requestChatId,
L1035:            requestId: resolvedRequestId,
L1036:            jobId,
L1037:            msSinceStart: Date.now() - requestStartedAt,
L1038:          });
L1039:          return { mode: 'async' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L1040:        }
L1041:
L1042:        setStatusIfActive('ready');
L1043:        return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
L1044:      } catch (error: any) {
L1045:        if (error.name === 'AbortError') {
L1046:          console.log('Request aborted');
L1047:          stopStreamTicker();
L1048:          streamContent = '';
L1049:          streamDisplayContent = '';
L1050:          streamQueuedContent = '';
L1051:          streamCompleted = false;
L1052:          pendingAssistantMessage = null;
L1053:          void diagLog('chat.request.aborted', {
L1054:            chatId: requestChatId,
L1055:            requestId: resolvedRequestId,
L1056:            jobId,
L1057:            msSinceStart: Date.now() - requestStartedAt,
L1058:          });
L1059:          // Stop should be instant and should not be overridden by late updates.
L1060:          if (isChatActive() && isRequestActive()) {
L1061:            setStatusIfActive('ready');
L1062:          }
L1063:          return;
L1064:        } else {
L1065:          console.error('Chat error:', error);
L1066:          hapticErrorOnce();
L1067:          setStatusIfActive('error');
L1068:          void diagLog('chat.request.exception', {
L1069:            chatId: requestChatId,
L1070:            requestId: resolvedRequestId,
L1071:            jobId,
L1072:            errorName: error?.name,
L1073:            errorMessage: error?.message,
L1074:          });
L1075:        }
L1076:        setDataStreamIfActive(null);
L1077:        throw error;
L1078:      } finally {
L1079:        controllerRef.current = null;
L1080:      }
L1081:    },
L1082:    [limitInfo, onFinish, signMessage, userId, walletAddress]
L1083:  );
L1084:
L1085:  const askAi = useCallback(
L1086:    async (prompt: string, options: AskAiOptions = {}) => {
L1087:      const { attachments = [], webSearch = false } = options;
L1088:      const trimmedPrompt = prompt.trim();
L1089:      if (!trimmedPrompt && attachments.length === 0) {
L1090:        console.warn('⚠️ [CHAT] No prompt or attachments provided');
L1091:        return;
L1092:      }
L1093:
L1094:      const { promptPayload, userMessage, sanitizedPiiSettings } = buildPromptRequest(
L1095:        prompt,
L1096:        options
L1097:      );
L1098:
L1099:      if (sanitizedPiiSettings.skipAll) {
L1100:        console.log('🛡️ [CHAT] User opted out of PII redaction for this request');
L1101:      } else {
L1102:        console.log(
L1103:          '🛡️ [CHAT] Redacting PII entities:',
L1104:          sanitizedPiiSettings.entities.length
L1105:        );
L1106:      }
L1107:
L1108:      console.log('🚀 [CHAT] Starting chat request:', {
L1109:        modelId: promptPayload.modelId,
L1110:        attachmentsCount: attachments.length,
L1111:        webSearch,
L1112:        piiRedactionEnabled: !sanitizedPiiSettings.skipAll,
L1113:        piiEntityCount: sanitizedPiiSettings.entities.length,
L1114:      });
L1115:
L1116:      if (webSearch) {
L1117:        console.log('🌐 [CHAT] Web search is ENABLED');
L1118:      }
L1119:
L1120:      if (attachments.length > 0) {
L1121:        console.log('📎 [CHAT] Processing attachments:', attachments.length);
L1122:      }
L1123:
L1124:      await sendPromptRequest({ promptPayload, userMessage });
L1125:    },
L1126:    [buildPromptRequest, sendPromptRequest]
L1127:  );
L1128:
L1129:  const stop = useCallback(() => {
L1130:    // Invalidate any in-flight request immediately to prevent late UI updates.
L1131:    requestTokenRef.current += 1;
L1132:    controllerRef.current?.abort();
L1133:    setStatus('ready');
L1134:    setDataStream(null);
L1135:  }, []);
L1136:
L1137:  const reload = useCallback(() => {
L1138:    if (lastPromptRef.current) {
L1139:      askAi(lastPromptRef.current);
L1140:    }
L1141:  }, [askAi]);
L1142:
L1143:  const loadChat = useCallback((newChatId: string, newMessages: ChatMessage[]) => {
L1144:    console.log('📂 [CHAT] Loading chat:', newChatId, 'with', newMessages.length, 'messages');
L1145:    activeChatIdRef.current = newChatId;
L1146:    setChatId(newChatId);
L1147:    setMessages(newMessages);
L1148:    setStatus('ready');
L1149:    setDataStream(null);
L1150:  }, []);
L1151:
L1152:  const startNewChat = useCallback(() => {
L1153:    console.log('✨ [CHAT] Starting new chat');
L1154:    const newId = generateId();
L1155:    activeChatIdRef.current = newId;
L1156:    setChatId(newId);
L1157:    setMessages([]);
L1158:    setStatus('ready');
L1159:    setDataStream(null);
L1160:  }, []);
L1161:
L1162:  return {
L1163:    messages,
L1164:    status,
L1165:    dataStream,
L1166:    chatId,
L1167:    limitInfo,
L1168:    askAi,
L1169:    buildPromptRequest,
L1170:    sendPromptRequest,
L1171:    stop,
L1172:    reload,
L1173:    setMessages,
L1174:    loadChat,
L1175:    startNewChat,
L1176:    clearLimitInfo,
L1177:  };
L1178:}
L1179:
```

### 19.12 `hooks/useChat.ts` - verbatim chunk (L521-L840)

```ts
L521:      };
L522:
L523:      const getPiiCountsForMessage = (messageId?: string) => {
L524:        if (!messageId) return undefined;
L525:        return piiCountsByMessageId[messageId];
L526:      };
L527:
L528:      let streamContent = '';
L529:      let streamDisplayContent = '';
L530:      let streamQueuedContent = '';
L531:      let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;
L532:      let streamCompleted = false;
L533:      let pendingAssistantMessage: { id?: string; content: string; createdAt?: number } | null = null;
L534:      const fallbackStreamId = generateId();
L535:      let assistantMessageId: string | null = null;
L536:      const resolveAssistantId = (incomingId?: string) => {
L537:        if (incomingId) {
L538:          assistantMessageId = incomingId;
L539:        }
L540:        return assistantMessageId || fallbackStreamId;
L541:      };
L542:
L543:      const stopStreamTicker = () => {
L544:        if (!streamFlushTimer) return;
L545:        clearTimeout(streamFlushTimer);
L546:        streamFlushTimer = null;
L547:      };
L548:
L549:      const renderStreamDisplay = () => {
L550:        const liveAssistantId = resolveAssistantId();
L551:        const replacements = getPiiParametersForAssistant(liveAssistantId);
L552:        const { text: displayContent, segments } = hydrateContentWithPii(
L553:          unwrapLinkOnlyCodeFences(streamDisplayContent),
L554:          replacements
L555:        );
L556:        const countsForStream =
L557:          getPiiCountsForMessage(liveAssistantId) ??
L558:          (replacements ? summarizePiiPlaceholders(Object.keys(replacements)) : undefined);
L559:        setDataStreamIfActive({
L560:          messageId: liveAssistantId,
L561:          content: displayContent,
L562:          piiSegments: segments.length > 0 ? segments : undefined,
L563:          piiRedactionCounts: countsForStream && countsForStream.length > 0 ? countsForStream : undefined,
L564:        });
L565:      };
L566:
L567:      const markRequestDone = () => {
L568:        stopStreamTicker();
L569:        streamContent = '';
L570:        streamDisplayContent = '';
L571:        streamQueuedContent = '';
L572:        streamCompleted = false;
L573:        pendingAssistantMessage = null;
L574:        setDataStreamIfActive(null);
L575:        setStatusIfActive('ready');
L576:        abortStream();
L577:      };
L578:
L579:      let geminiMetadata: Record<string, any> | null = null;
L580:      let xaiMetadata: Record<string, any> | null = null;
L581:
L582:      const finalizeAssistantMessage = (
L583:        assistant?: { id?: string; content: string; createdAt?: number },
L584:        options?: { forcedStop?: boolean }
L585:      ) => {
L586:        if (!assistant && !streamContent) {
L587:          return;
L588:        }
L589:
L590:        // Request completion haptic (skip if user explicitly stopped)
L591:        if (!options?.forcedStop) {
L592:          hapticCompletionOnce();
L593:        }
L594:
L595:        const resolvedAssistantId = resolveAssistantId(assistant?.id);
L596:        const rawContent = unwrapLinkOnlyCodeFences(assistant?.content ?? streamContent);
L597:        const replacements = getPiiParametersForAssistant(resolvedAssistantId);
L598:        const { text: finalContent, segments } = hydrateContentWithPii(rawContent, replacements);
L599:        const piiRedactionCounts =
L600:          getPiiCountsForMessage(resolvedAssistantId) ??
L601:          (replacements ? summarizePiiPlaceholders(Object.keys(replacements)) : undefined);
L602:
L603:        const finalMessage: ChatMessage = {
L604:          id: resolvedAssistantId,
L605:          role: 'assistant',
L606:          content: finalContent,
L607:          createdAt: assistant?.createdAt || Date.now(),
L608:          metadata: {
L609:            assistantMessageId: resolvedAssistantId,
L610:            piiParameters: getPiiParametersForAssistant(resolvedAssistantId),
L611:            piiSegments: segments.length > 0 ? segments : undefined,
L612:            piiRedactionCounts: piiRedactionCounts && piiRedactionCounts.length > 0 ? piiRedactionCounts : undefined,
L613:            geminiMetadata: geminiMetadata || undefined,
L614:            xaiMetadata: xaiMetadata || undefined,
L615:            stoppedEarly: options?.forcedStop,
L616:          },
L617:        };
L618:
L619:        updateMessagesIfActive((prev) => [...prev, finalMessage]);
L620:        markRequestDone();
L621:        if (onFinish) {
L622:          onFinish(finalMessage, { chatId: requestChatId });
L623:        }
L624:      };
L625:
L626:      const finalizeStreamIfReady = () => {
L627:        if (!streamCompleted || streamQueuedContent.length > 0) {
L628:          return;
L629:        }
L630:        const assistant = pendingAssistantMessage ?? undefined;
L631:        pendingAssistantMessage = null;
L632:        streamCompleted = false;
L633:        finalizeAssistantMessage(assistant);
L634:      };
L635:
L636:      const tickStream = () => {
L637:        streamFlushTimer = null;
L638:        const now = Date.now();
L639:        if (lastStreamUiTickAt) {
L640:          const gapMs = now - lastStreamUiTickAt;
L641:          const msSinceToken = lastStreamTokenAt ? now - lastStreamTokenAt : null;
L642:          if (
L643:            gapMs >= STREAM_UI_GAP_LOG_MS &&
L644:            msSinceToken !== null &&
L645:            msSinceToken < STREAM_TOKEN_GAP_LOG_MS
L646:          ) {
L647:            void diagLog('chat.stream.ui_gap', {
L648:              chatId: requestChatId,
L649:              requestId: resolvedRequestId,
L650:              jobId,
L651:              ms: gapMs,
L652:              queuedChars: streamQueuedContent.length,
L653:              displayedChars: streamDisplayContent.length,
L654:              msSinceToken,
L655:            });
L656:          }
L657:        }
L658:        lastStreamUiTickAt = now;
L659:        if (!isChatActive() || !isRequestActive()) {
L660:          streamQueuedContent = '';
L661:          streamCompleted = false;
L662:          pendingAssistantMessage = null;
L663:          return;
L664:        }
L665:
L666:        if (!streamQueuedContent) {
L667:          finalizeStreamIfReady();
L668:          return;
L669:        }
L670:
L671:        const takeCount = Math.min(streamQueuedContent.length, STREAM_UI_CHARS_PER_TICK);
L672:        streamDisplayContent += streamQueuedContent.slice(0, takeCount);
L673:        streamQueuedContent = streamQueuedContent.slice(takeCount);
L674:        renderStreamDisplay();
L675:
L676:        if (streamQueuedContent.length > 0) {
L677:          streamFlushTimer = setTimeout(tickStream, STREAM_UI_TICK_MS);
L678:          return;
L679:        }
L680:
L681:        finalizeStreamIfReady();
L682:      };
L683:
L684:      const startStreamTicker = (immediate: boolean = false) => {
L685:        if (streamFlushTimer) return;
L686:        if (immediate) {
L687:          tickStream();
L688:          return;
L689:        }
L690:        streamFlushTimer = setTimeout(tickStream, STREAM_UI_TICK_MS);
L691:      };
L692:
L693:      const handleStreamComplete = (
L694:        assistant?: { id?: string; content: string; createdAt?: number }
L695:      ) => {
L696:        if (!assistant && !streamContent) {
L697:          return;
L698:        }
L699:
L700:        if (!streamContent && assistant?.content) {
L701:          finalizeAssistantMessage(assistant);
L702:          return;
L703:        }
L704:
L705:        if (assistant) {
L706:          pendingAssistantMessage = assistant;
L707:        }
L708:        streamCompleted = true;
L709:
L710:        if (!streamQueuedContent) {
L711:          finalizeStreamIfReady();
L712:          return;
L713:        }
L714:
L715:        startStreamTicker();
L716:      };
L717:
L718:      try {
L719:        const promptUrl = buildTeeEnclaveUrl('/prompt');
L720:        if (!promptUrl) {
L721:          console.error('❌ [CHAT] TEE enclave URL not configured');
L722:          throw new Error('TEE enclave URL not configured');
L723:        }
L724:
L725:        onRequestMeta?.({ requestId: resolvedRequestId, chatId: requestChatId });
L726:
L727:        const preferAsync =
L728:          typeof preferAsyncOverride === 'boolean'
L729:            ? preferAsyncOverride
L730:            : Platform.OS === 'ios' && !__DEV__;
L731:        const expectAsyncAcceptance = preferAsync;
L732:
L733:        void diagLog('chat.request.headers', {
L734:          chatId: requestChatId,
L735:          requestId: resolvedRequestId,
L736:          preferAsync,
L737:        });
L738:
L739:        await new Promise((resolve) => setTimeout(resolve, 100));
L740:        // If the user pressed Stop during the submit->streaming transition, bail immediately.
L741:        if (!isChatActive() || !isRequestActive() || controller.signal.aborted) {
L742:          void diagLog('chat.request.bail_before_streaming', {
L743:            chatId: requestChatId,
L744:            requestId: resolvedRequestId,
L745:            isChatActive: isChatActive(),
L746:            isRequestActive: isRequestActive(),
L747:            aborted: controller.signal.aborted,
L748:          });
L749:          markRequestDone();
L750:          return;
L751:        }
L752:        setStatusIfActive('streaming');
L753:        void diagLog('chat.request.streaming_start', {
L754:          chatId: requestChatId,
L755:          requestId: resolvedRequestId,
L756:        });
L757:
L758:        const resolvedWalletAddress = walletAddress?.trim();
L759:        if (!resolvedWalletAddress) {
L760:          console.error('❌ [CHAT] Cannot send prompt: walletAddress not ready');
L761:          throw new Error('Cannot send prompt: walletAddress not ready');
L762:        }
L763:        if (!signMessage) {
L764:          console.error('❌ [CHAT] Cannot send prompt: signMessage not available');
L765:          throw new Error('Cannot send prompt: signMessage not available');
L766:        }
L767:        const authMessage = buildAuthMessage('prompt');
L768:        const signature = await signMessage(authMessage);
L769:
L770:        const headers: Record<string, string> = {
L771:          ...(buildApiHeaders(resolvedWalletAddress, resolvedRequestId) as any),
L772:          ...(buildWalletAuthHeaders(
L773:            resolvedWalletAddress,
L774:            authMessage,
L775:            signature
L776:          ) as Record<string, string>),
L777:        };
L778:        if (preferAsync) {
L779:          headers['Prefer'] = 'respond-async';
L780:        }
L781:
L782:        const videoAttachments = userMessage.attachments?.filter((a) => a.type === 'video') || [];
L783:        if (videoAttachments.length > MAX_VIDEO_FILES) {
L784:          console.warn(
L785:            `⚠️ [CHAT] Too many video attachments (${videoAttachments.length}); only the first ${MAX_VIDEO_FILES} will be sent.`
L786:          );
L787:        }
L788:
L789:        const { message, modelId, userId: _payloadUserId, chatId: _payloadChatId, ...restPayload } =
L790:          promptPayload;
L791:        const teePayload = {
L792:          userId: resolvedUserId,
L793:          chatId: requestChatId,
L794:          modelId,
L795:          message,
L796:          walletAddress: resolvedWalletAddress,
L797:          authMessage,
L798:          signature,
L799:          ...restPayload,
L800:        };
L801:
L802:        let body: any = JSON.stringify(teePayload);
L803:        if (videoAttachments.length > 0) {
L804:          const video = videoAttachments[0];
L805:          if (!video.uri) {
L806:            throw new Error('Video attachment is missing a file URI');
L807:          }
L808:          const form = new FormData();
L809:          form.append('payload', JSON.stringify(teePayload));
L810:          form.append(
L811:            'file',
L812:            {
L813:              uri: video.uri,
L814:              name: video.name || 'video.mp4',
L815:              type: video.mimeType || 'video/mp4',
L816:            } as any
L817:          );
L818:          body = form;
L819:          delete headers['Content-Type'];
L820:        }
L821:
L822:        const promptRequestUrl = new URL(promptUrl);
L823:        if (ALLOW_LEGACY_AUTH_QUERY) {
L824:          promptRequestUrl.searchParams.set('walletAddress', resolvedWalletAddress);
L825:          promptRequestUrl.searchParams.set('authMessage', authMessage);
L826:          promptRequestUrl.searchParams.set('message', authMessage);
L827:          promptRequestUrl.searchParams.set('signature', signature);
L828:        }
L829:
L830:        const ndjsonStream = streamNdjson(
L831:          promptRequestUrl.toString(),
L832:          {
L833:            method: 'POST',
L834:            headers,
L835:            body,
L836:            signal: controller.signal,
L837:          },
L838:          { requestId: resolvedRequestId }
L839:        );
L840:
```

### 19.13 `app/chat.tsx` - verbatim chunk (L851-L1275)

```ts
L851:            },
L852:          };
L853:        }
L854:
L855:        if (baseMessage.role === 'assistant' && typeof baseMessage.content === 'string') {
L856:          if (replacements) {
L857:            const { text, segments } = hydrateContentWithPii(baseMessage.content, replacements);
L858:            if (chatIdValue && segments.length > 0) {
L859:              cacheMessagePiiSegments(chatIdValue, baseMessage.id, segments);
L860:            }
L861:
L862:            return {
L863:              ...baseMessage,
L864:              content: text,
L865:              metadata:
L866:                segments.length > 0
L867:                  ? {
L868:                      assistantMessageId: msg.id,
L869:                      piiParameters: replacements,
L870:                      piiSegments: segments,
L871:                    }
L872:                  : undefined,
L873:            };
L874:          }
L875:
L876:          const cachedSegments = chatIdValue
L877:            ? getCachedMessagePiiSegments(chatIdValue, baseMessage.id)
L878:            : undefined;
L879:          if (cachedSegments && cachedSegments.length > 0) {
L880:            return {
L881:              ...baseMessage,
L882:              metadata: {
L883:                assistantMessageId: msg.id,
L884:                piiSegments: cachedSegments,
L885:              },
L886:            };
L887:          }
L888:        }
L889:
L890:        return baseMessage;
L891:      });
L892:    },
L893:    [
L894:      cacheChatPiiParameters,
L895:      cacheMessagePiiSegments,
L896:      getCachedChatPiiParameters,
L897:      getCachedMessagePiiSegments,
L898:    ]
L899:  );
L900:
L901:  const handleSelectChat = async (selectedChatId: string) => {
L902:    console.log('🔄 [CHAT SCREEN] Loading chat:', selectedChatId);
L903:    if (!userHash) return;
L904:    setPromptStatus(null);
L905:
L906:    // Avoid switching chats while a response is in-flight; this can orphan the stream.
L907:    if ((status === 'streaming' || status === 'submitted') && selectedChatId !== chatId) {
L908:      setPromptStatus({
L909:        type: 'info',
L910:        message: 'Finish or stop the current response before switching chats.',
L911:      });
L912:      return;
L913:    }
L914:
L915:    const chatData = await fetchChat(userHash, selectedChatId);
L916:    if (chatData?.piiParameters) {
L917:      cacheChatPiiParameters(selectedChatId, chatData.piiParameters);
L918:    }
L919:    const formattedMessages = mapApiMessagesToChatMessages(selectedChatId, chatData);
L920:    if (chatData?.title) {
L921:      updateLocalChatTitle(selectedChatId, chatData.title);
L922:    }
L923:    if (formattedMessages.length > 0) {
L924:      loadChat(selectedChatId, formattedMessages);
L925:      syncHistoryWithMessages(selectedChatId, formattedMessages, chatData?.title);
L926:    }
L927:  };
L928:
L929:  const handleNewChat = () => {
L930:    console.log('✨ [CHAT SCREEN] Creating new chat');
L931:    setPromptStatus(null);
L932:    autoScrollPausedRef.current = false;
L933:    shouldAutoScrollRef.current = true;
L934:    setShowScrollToBottom(false);
L935:    startNewChat();
L936:  };
L937:
L938:  const handleStopStreaming = () => {
L939:    stop();
L940:  };
L941:
L942:  const reconcileChatAfterResume = useCallback(async () => {
L943:    if (!userHash || !chatId) {
L944:      return;
L945:    }
L946:    if (resumeReconcileInProgressRef.current) {
L947:      return;
L948:    }
L949:
L950:    const anchorChatId = inFlightChatIdRef.current;
L951:    const anchorMessageId = inFlightUserMessageIdRef.current;
L952:    const anchorStartedAt = inFlightStartedAtRef.current;
L953:    const requestId = inFlightRequestId || generateUuid();
L954:
L955:    console.log('🧭 [CHAT SCREEN] Resume reconcile anchors:', {
L956:      anchorChatId,
L957:      anchorMessageId,
L958:      anchorStartedAt,
L959:      currentChatId: chatId,
L960:    });
L961:
L962:    if (anchorChatId && anchorChatId !== chatId) {
L963:      // User navigated to a different chat; don't reconcile the wrong one.
L964:      return;
L965:    }
L966:
L967:    resumeReconcileInProgressRef.current = true;
L968:    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
L969:
L970:    const hasAssistantAfterAnchor = (messages: any[] | undefined | null): boolean => {
L971:      const list = Array.isArray(messages) ? messages : [];
L972:      if (list.length === 0) return false;
L973:
L974:      if (anchorMessageId) {
L975:        const anchorIdx = list.findIndex((m) => m?.id === anchorMessageId);
L976:        if (anchorIdx >= 0) {
L977:          return list
L978:            .slice(anchorIdx + 1)
L979:            .some(
L980:              (m) =>
L981:                (m?.role === 'assistant' || m?.role === 'Assistant') &&
L982:                typeof m?.content === 'string' &&
L983:                m.content.trim().length > 0
L984:            );
L985:        }
L986:      }
L987:
L988:      if (typeof anchorStartedAt === 'number' && anchorStartedAt > 0) {
L989:        return list.some((m) => {
L990:          if (!(m?.role === 'assistant' || m?.role === 'Assistant')) return false;
L991:          const createdAt = typeof m?.createdAt === 'number' ? m.createdAt : 0;
L992:          return createdAt >= anchorStartedAt && typeof m?.content === 'string' && m.content.trim().length > 0;
L993:        });
L994:      }
L995:
L996:      // Fallback: any assistant message exists.
L997:      return list.some(
L998:        (m) =>
L999:          (m?.role === 'assistant' || m?.role === 'Assistant') &&
L1000:          typeof m?.content === 'string' &&
L1001:          m.content.trim().length > 0
L1002:      );
L1003:    };
L1004:
L1005:    try {
L1006:      setPromptStatus({ type: 'info', message: 'Resuming…' });
L1007:
L1008:      // Backend-recommended minimum working flow:
L1009:      // Poll GET /chat until assistant appears, with backoff, up to 240s.
L1010:      const startedAt = Date.now();
L1011:      const maxWaitMs = 240000; // aligns with PROMPT_JOB_MAX_RUNTIME_MS in backend
L1012:      const fastWindowMs = 20000;
L1013:
L1014:      let attempt = 0;
L1015:      while (Date.now() - startedAt < maxWaitMs) {
L1016:        // Poll cadence:
L1017:        // - first ~20s: every 1–2s
L1018:        // - then: every 3–5s
L1019:        const elapsed = Date.now() - startedAt;
L1020:        const inFastWindow = elapsed < fastWindowMs;
L1021:        const nextDelay =
L1022:          (inFastWindow ? 1000 : 3000) +
L1023:          Math.floor(Math.random() * (inFastWindow ? 1000 : 2000));
L1024:
L1025:        const chatData = await fetchChat(userHash, chatId);
L1026:        if (!chatData?.messages || chatData.messages.length === 0) {
L1027:          attempt += 1;
L1028:          await sleep(nextDelay);
L1029:          continue;
L1030:        }
L1031:
L1032:        const hasAssistant = hasAssistantAfterAnchor(chatData.messages);
L1033:
L1034:        if (!hasAssistant) {
L1035:          console.log('🕰️ [CHAT SCREEN] Resume reconcile: assistant not persisted yet', {
L1036:            chatId,
L1037:            messageCount: chatData.messages.length,
L1038:          });
L1039:          void diagLog('chat.resume.chat_poll', {
L1040:            chatId,
L1041:            requestId,
L1042:            attempt,
L1043:            elapsedMs: elapsed,
L1044:            messageCount: chatData.messages.length,
L1045:          });
L1046:          attempt += 1;
L1047:          await sleep(nextDelay);
L1048:          continue;
L1049:        }
L1050:
L1051:        const formattedMessages = mapApiMessagesToChatMessages(chatId, chatData);
L1052:        if (chatData?.title) {
L1053:          updateLocalChatTitle(chatId, chatData.title);
L1054:        }
L1055:        if (formattedMessages.length > 0) {
L1056:          loadChat(chatId, formattedMessages);
L1057:          syncHistoryWithMessages(chatId, formattedMessages, chatData?.title);
L1058:        }
L1059:        await refreshHistory();
L1060:        setAsyncPending(false);
L1061:        setPromptStatus(null);
L1062:        return;
L1063:      }
L1064:
L1065:      // Timed out: clear the sticky loading state but keep the chat usable.
L1066:      setAsyncPending(false);
L1067:      setPromptStatus({ type: 'info', message: 'Still generating — pull to refresh.' });
L1068:    } catch (error) {
L1069:      console.error('❌ [CHAT SCREEN] Error reconciling chat after resume:', error);
L1070:      setAsyncPending(false);
L1071:    } finally {
L1072:      resumeReconcileInProgressRef.current = false;
L1073:    }
L1074:  }, [
L1075:    chatId,
L1076:    fetchChat,
L1077:    loadChat,
L1078:    mapApiMessagesToChatMessages,
L1079:    refreshHistory,
L1080:    syncHistoryWithMessages,
L1081:    updateLocalChatTitle,
L1082:    userHash,
L1083:  ]);
L1084:
L1085:  const pauseAutoScrollIfNeeded = useCallback(() => {
L1086:    // Only aggressively pause during streaming; otherwise keep existing behavior.
L1087:    if (status !== 'streaming' && status !== 'submitted') {
L1088:      return;
L1089:    }
L1090:
L1091:    autoScrollPausedRef.current = true;
L1092:    shouldAutoScrollRef.current = false;
L1093:    setShowScrollToBottom(true);
L1094:  }, [status]);
L1095:
L1096:  const handleScrollBeginDrag = useCallback(() => {
L1097:    isDraggingRef.current = true;
L1098:    pauseAutoScrollIfNeeded();
L1099:  }, [pauseAutoScrollIfNeeded]);
L1100:
L1101:  const handleScrollEndDrag = useCallback(() => {
L1102:    isDraggingRef.current = false;
L1103:
L1104:    // If the user ended the gesture at the bottom, resume auto-follow.
L1105:    if (lastDistanceFromBottomRef.current < 24) {
L1106:      autoScrollPausedRef.current = false;
L1107:      shouldAutoScrollRef.current = true;
L1108:      setShowScrollToBottom(false);
L1109:    }
L1110:  }, []);
L1111:
L1112:  const handleMomentumScrollBegin = useCallback(() => {
L1113:    isDraggingRef.current = true;
L1114:  }, []);
L1115:
L1116:  const handleMomentumScrollEnd = useCallback(() => {
L1117:    isDraggingRef.current = false;
L1118:
L1119:    // If momentum finished at the bottom, resume auto-follow.
L1120:    if (lastDistanceFromBottomRef.current < 24) {
L1121:      autoScrollPausedRef.current = false;
L1122:      shouldAutoScrollRef.current = true;
L1123:      setShowScrollToBottom(false);
L1124:    }
L1125:  }, []);
L1126:
L1127:  const handleScroll = useCallback((event: any) => {
L1128:    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
L1129:    const distanceFromBottom =
L1130:      contentSize.height - (layoutMeasurement.height + contentOffset.y);
L1131:
L1132:    const nearBottom = distanceFromBottom < 120;
L1133:    const atBottom = distanceFromBottom < 24;
L1134:    lastDistanceFromBottomRef.current = distanceFromBottom;
L1135:
L1136:    // Allow auto-follow to resume when the user manually returns to the bottom.
L1137:    if (autoScrollPausedRef.current && atBottom && !isDraggingRef.current) {
L1138:      autoScrollPausedRef.current = false;
L1139:    }
L1140:
L1141:    shouldAutoScrollRef.current = nearBottom && !autoScrollPausedRef.current;
L1142:    setShowScrollToBottom(autoScrollPausedRef.current ? !atBottom : !nearBottom);
L1143:  }, []);
L1144:
L1145:  const handleScrollToBottom = useCallback(() => {
L1146:    if (!scrollViewRef.current) return;
L1147:    scrollViewRef.current.scrollToEnd({ animated: true });
L1148:    autoScrollPausedRef.current = false;
L1149:    shouldAutoScrollRef.current = true;
L1150:    setShowScrollToBottom(false);
L1151:  }, []);
L1152:
L1153:  const refreshActiveChat = useCallback(async () => {
L1154:    if (!userHash || !chatId) {
L1155:      console.log('⚠️ [CHAT SCREEN] Missing user or chat ID, skipping foreground refresh');
L1156:      shouldRefreshOnActiveRef.current = false;
L1157:      return;
L1158:    }
L1159:
L1160:    try {
L1161:      console.log('🔁 [CHAT SCREEN] App returned to foreground, refreshing chat:', chatId);
L1162:      await refreshHistory();
L1163:      const chatData = await fetchChat(userHash, chatId);
L1164:      if (chatData?.piiParameters) {
L1165:        cacheChatPiiParameters(chatId, chatData.piiParameters);
L1166:      }
L1167:      const formattedMessages = mapApiMessagesToChatMessages(chatId, chatData);
L1168:      if (chatData?.title) {
L1169:        updateLocalChatTitle(chatId, chatData.title);
L1170:      }
L1171:      if (formattedMessages.length > 0) {
L1172:        loadChat(chatId, formattedMessages);
L1173:        syncHistoryWithMessages(chatId, formattedMessages, chatData?.title);
L1174:      }
L1175:    } catch (error) {
L1176:      console.error('❌ [CHAT SCREEN] Error refreshing chat on resume:', error);
L1177:    } finally {
L1178:      shouldRefreshOnActiveRef.current = false;
L1179:    }
L1180:  }, [chatId, fetchChat, loadChat, mapApiMessagesToChatMessages, refreshHistory, userHash]);
L1181:
L1182:  useEffect(() => {
L1183:    const currentStreaming = status === 'streaming' || status === 'submitted';
L1184:    isStreamingRef.current = currentStreaming;
L1185:    uiStreamingRef.current =
L1186:      currentStreaming || (streamingChatId !== null && streamingChatId === chatId);
L1187:
L1188:    const appIsActive = appStateRef.current === 'active';
L1189:    if (!currentStreaming && shouldRefreshOnActiveRef.current && appIsActive) {
L1190:      console.log('✅ [CHAT SCREEN] Stream finished while active; running deferred refresh');
L1191:      shouldRefreshOnActiveRef.current = false;
L1192:      refreshActiveChat();
L1193:    }
L1194:  }, [chatId, refreshActiveChat, status, streamingChatId]);
L1195:
L1196:  useEffect(() => {
L1197:    if (status === 'streaming' || status === 'submitted') {
L1198:      lastStreamActivityAtRef.current = Date.now();
L1199:      return;
L1200:    }
L1201:
L1202:    if (dataStream) {
L1203:      lastStreamActivityAtRef.current = Date.now();
L1204:    }
L1205:  }, [dataStream, status]);
L1206:
L1207:  useEffect(() => {
L1208:    const handleAppStateChange = (nextAppState: AppStateStatus) => {
L1209:      const previousState = appStateRef.current;
L1210:      appStateRef.current = nextAppState;
L1211:
L1212:      void diagLog('chat.appstate', {
L1213:        previousState,
L1214:        nextAppState,
L1215:        status,
L1216:        isStreaming: isStreamingRef.current,
L1217:        uiStreaming: uiStreamingRef.current,
L1218:        chatId,
L1219:      });
L1220:
L1221:      if ((nextAppState === 'background' || nextAppState === 'inactive') && isStreamingRef.current) {
L1222:        // IMPORTANT: Do NOT explicitly abort here.
L1223:        // iOS may suspend networking; explicitly aborting tends to cancel server work.
L1224:        // Instead, mark that we should reconcile on foreground.
L1225:        backgroundAbortedRef.current = true;
L1226:        shouldRefreshOnActiveRef.current = true;
L1227:      }
L1228:
L1229:      const returningToActive =
L1230:        nextAppState === 'active' && (previousState === 'background' || previousState === 'inactive');
L1231:
L1232:      if (returningToActive) {
L1233:        // If we intentionally aborted due to backgrounding, immediately reconcile.
L1234:        if (backgroundAbortedRef.current) {
L1235:          backgroundAbortedRef.current = false;
L1236:          void diagLog('chat.resume.reconcile_trigger', { reason: 'background_aborted', chatId, status });
L1237:          reconcileChatAfterResume();
L1238:          return;
L1239:        }
L1240:        // If the UI still thinks we're streaming, iOS likely suspended the stream.
L1241:        // Reconcile from server state even if we missed the background flag (race conditions).
L1242:        if (uiStreamingRef.current) {
L1243:          shouldRefreshOnActiveRef.current = false;
L1244:          // No delay-based “fix”: reconcile immediately on foreground.
L1245:          void diagLog('chat.resume.reconcile_trigger', { reason: 'ui_streaming', chatId, status });
L1246:          reconcileChatAfterResume();
L1247:          return;
L1248:        }
L1249:      }
L1250:    };
L1251:
L1252:    const subscription = AppState.addEventListener('change', handleAppStateChange);
L1253:    return () => {
L1254:      subscription.remove();
L1255:      if (resumeGraceTimerRef.current) {
L1256:        clearTimeout(resumeGraceTimerRef.current);
L1257:        resumeGraceTimerRef.current = null;
L1258:      }
L1259:    };
L1260:  }, [reconcileChatAfterResume, refreshActiveChat, stop]);
L1261:
L1262:  // Allow push/deeplink to select a chat directly: /chat?chatId=...
L1263:  useEffect(() => {
L1264:    const paramChatId = typeof params?.chatId === 'string' ? params.chatId : undefined;
L1265:    if (!paramChatId) return;
L1266:    if (!userHash) return;
L1267:    if (paramChatId === chatId) return;
L1268:    handleSelectChat(paramChatId);
L1269:  }, [chatId, handleSelectChat, inFlightJobId, inFlightRequestId, params?.chatId, userHash]);
L1270:
L1271:  const handleCloseLimitModal = () => {
L1272:    setShowLimitModal(false);
L1273:  };
L1274:
L1275:  const handleUpgrade = () => {
```

### 19.14 `app/chat.tsx` - verbatim chunk (L1276-L1700)

```ts
L1276:    setShowLimitModal(false);
L1277:    clearLimitInfo();
L1278:    router.push('/manage');
L1279:  };
L1280:
L1281:  const daysUntilReset =
L1282:    typeof limitInfo?.daysUntilReset === 'number'
L1283:      ? Math.ceil(limitInfo.daysUntilReset)
L1284:      : null;
L1285:
L1286:  // Edge swipe gesture to open drawer
L1287:  const edgeSwipeGesture = Gesture.Pan()
L1288:    .onUpdate((event) => {
L1289:      // Only trigger if swipe starts from left edge (first 50px)
L1290:      if (event.absoluteX < 50 && event.translationX > 20) {
L1291:        setIsDrawerOpen(true);
L1292:      }
L1293:    });
L1294:
L1295:  if (!isAuthenticated) {
L1296:    return null;
L1297:  }
L1298:
L1299:  return (
L1300:    <GestureDetector gesture={edgeSwipeGesture}>
L1301:      <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
L1302:        <KeyboardAvoidingView
L1303:          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
L1304:          style={styles.keyboardView}
L1305:          keyboardVerticalOffset={0}
L1306:        >
L1307:          {/* Header */}
L1308:          <View style={[styles.header, { borderBottomColor: border }]}>
L1309:            <View style={styles.headerLeft}>
L1310:              <TouchableOpacity
L1311:                onPress={() => {
L1312:                  hapticLight();
L1313:                  setIsDrawerOpen(true);
L1314:                }}
L1315:                style={styles.menuButton}
L1316:                activeOpacity={0.6}
L1317:              >
L1318:                <MenuIcon size={22} color={text} />
L1319:              </TouchableOpacity>
L1320:              <PryvLogo size={28} />
L1321:              <TouchableOpacity
L1322:                onPress={() => {
L1323:                  hapticLight();
L1324:                  handleNewChat();
L1325:                }}
L1326:                style={styles.headerIconButton}
L1327:                activeOpacity={0.6}
L1328:                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
L1329:                accessibilityRole="button"
L1330:                accessibilityLabel="New chat"
L1331:              >
L1332:                <PlusIcon size={20} color={text} />
L1333:              </TouchableOpacity>
L1334:            </View>
L1335:            <View style={styles.headerRight}>
L1336:              <ModelSelector
L1337:                selectedModel={selectedModel}
L1338:                onSelectModel={handleSelectModel}
L1339:                disabled={status === 'streaming' || status === 'submitted'}
L1340:                disabledModels={webSearchEnabled ? modelsWithoutWebSearch : undefined}
L1341:              />
L1342:              <TouchableOpacity
L1343:                onPress={() => {
L1344:                  hapticLight();
L1345:                  handleThemeToggle();
L1346:                }}
L1347:                style={styles.iconButton}
L1348:              >
L1349:                {colorScheme === 'dark' ? (
L1350:                  <SunIcon size={20} color={text} />
L1351:                ) : (
L1352:                  <MoonIcon size={20} color={text} />
L1353:                )}
L1354:              </TouchableOpacity>
L1355:              <TouchableOpacity
L1356:                onPress={() => {
L1357:                  hapticLight();
L1358:                  router.push('/manage');
L1359:                }}
L1360:                onLongPress={() => {
L1361:                  if (!DIAGNOSTICS_ENABLED) {
L1362:                    return;
L1363:                  }
L1364:                  hapticLight();
L1365:                  router.push('/diagnostics');
L1366:                }}
L1367:                delayLongPress={250}
L1368:                style={styles.iconButton}
L1369:              >
L1370:                <SettingsIcon size={20} color={text} />
L1371:              </TouchableOpacity>
L1372:            </View>
L1373:          </View>
L1374:
L1375:        {/* Messages */}
L1376:        <View style={styles.messagesWrapper}>
L1377:          <ScrollView
L1378:            ref={scrollViewRef}
L1379:            style={styles.messagesContainer}
L1380:            contentContainerStyle={styles.messagesContent}
L1381:            showsVerticalScrollIndicator={false}
L1382:            scrollEventThrottle={16}
L1383:            onScroll={handleScroll}
L1384:            onScrollBeginDrag={handleScrollBeginDrag}
L1385:            onScrollEndDrag={handleScrollEndDrag}
L1386:            onMomentumScrollBegin={handleMomentumScrollBegin}
L1387:            onMomentumScrollEnd={handleMomentumScrollEnd}
L1388:          >
L1389:            {messages.length === 0 && !dataStream && <Greeting />}
L1390:            
L1391:            {messages.map((message) => (
L1392:              <View key={message.id}>
L1393:                <Message message={message} />
L1394:                <MessageActions message={message} onEdit={handleStartEditMessage} />
L1395:              </View>
L1396:            ))}
L1397:
L1398:            {/* Show loading animation when submitted OR when streaming but no data yet */}
L1399:            {shouldShowThinking && <ThinkingMessage />}
L1400:            
L1401:            {/* Show streaming message once we have data */}
L1402:            {status === 'streaming' && dataStream && dataStream.content && (
L1403:              <Message dataStream={dataStream} />
L1404:            )}
L1405:          </ScrollView>
L1406:          {promptStatus && (
L1407:            <Text
L1408:              style={[
L1409:                styles.promptStatusText,
L1410:                {
L1411:                  color:
L1412:                    promptStatus.type === 'error'
L1413:                      ? destructive
L1414:                      : promptStatus.type === 'success'
L1415:                      ? brandBlue
L1416:                      : subtleText,
L1417:                },
L1418:              ]}
L1419:            >
L1420:              {promptStatus.message}
L1421:            </Text>
L1422:          )}
L1423:
L1424:          {showScrollToBottom && (
L1425:            <TouchableOpacity
L1426:              style={[styles.scrollToBottomButton, { backgroundColor: brandBlue }]}
L1427:              onPress={() => {
L1428:                hapticLight();
L1429:                handleScrollToBottom();
L1430:              }}
L1431:              activeOpacity={0.85}
L1432:            >
L1433:              <Text style={styles.scrollToBottomText}>Jump to latest</Text>
L1434:            </TouchableOpacity>
L1435:          )}
L1436:        </View>
L1437:
L1438:          {/* Input */}
L1439:          <View style={styles.inputWrapper}>
L1440:            {editingMessageId && (
L1441:              <View
L1442:                style={[
L1443:                  styles.editingBanner,
L1444:                  { backgroundColor: card, borderColor: border },
L1445:                ]}
L1446:              >
L1447:                <View style={styles.editingTextContainer}>
L1448:                  <Text style={[styles.editingLabel, { color: text }]}>Editing previous message</Text>
L1449:                  {editingMessagePreview ? (
L1450:                    <Text
L1451:                      numberOfLines={1}
L1452:                      style={[styles.editingPreview, { color: subtleText }]}
L1453:                    >
L1454:                      {editingMessagePreview}
L1455:                    </Text>
L1456:                  ) : null}
L1457:                </View>
L1458:                <TouchableOpacity
L1459:                  onPress={() => {
L1460:                    hapticLight();
L1461:                    handleCancelEdit();
L1462:                  }}
L1463:                  style={styles.editingCancelButton}
L1464:                >
L1465:                  <Text style={[styles.editingCancelText, { color: destructive }]}>Cancel</Text>
L1466:                </TouchableOpacity>
L1467:              </View>
L1468:            )}
L1469:            <MultimodalInput
L1470:              value={input}
L1471:              onChangeText={setInput}
L1472:              onSubmit={handleSubmit}
L1473:              onStop={handleStopStreaming}
L1474:              status={status}
L1475:              disabled={!isAuthenticated || !userHash || userHash.length < 10 || isAnotherChatStreaming}
L1476:              onPressPiiSettings={() => setShowPiiModal(true)}
L1477:              piiEnabled={piiEnabled}
L1478:              piiCount={piiSettings.entities.length}
L1479:              piiDisabled={piiSettingsLoading}
L1480:              piiLoading={piiSettingsLoading}
L1481:              webSearchEnabled={webSearchEnabled}
L1482:              onToggleWebSearch={handleToggleWebSearch}
L1483:              webSearchDisabled={!selectedModelSupportsWebSearch}
L1484:            />
L1485:          </View>
L1486:        </KeyboardAvoidingView>
L1487:
L1488:        {/* Chat Drawer */}
L1489:        <ChatDrawer
L1490:          isOpen={isDrawerOpen}
L1491:          onClose={() => setIsDrawerOpen(false)}
L1492:          onSelectChat={handleSelectChat}
L1493:          onNewChat={handleNewChat}
L1494:          userId={userHash || undefined}
L1495:          currentChatId={chatId}
L1496:          streamingChatId={streamingChatId}
L1497:        />
L1498:
L1499:        {/* Usage Limit Modal */}
L1500:        <Modal
L1501:          visible={showLimitModal}
L1502:          transparent
L1503:          animationType="fade"
L1504:          onRequestClose={handleCloseLimitModal}
L1505:        >
L1506:          <Pressable
L1507:            style={styles.modalOverlay}
L1508:            onPress={() => {
L1509:              hapticLight();
L1510:              handleCloseLimitModal();
L1511:            }}
L1512:          >
L1513:            <Pressable
L1514:              style={[
L1515:                styles.limitModalContent,
L1516:                { backgroundColor: card, borderColor: border },
L1517:              ]}
L1518:              onPress={(event) => event.stopPropagation()}
L1519:            >
L1520:              <Text style={[styles.limitModalTitle, { color: text }]}>
L1521:                Usage Limit Reached
L1522:              </Text>
L1523:              <Text style={[styles.limitModalSubtitle, { color: subtleText }]}>
L1524:                You’ve used all available requests on your current plan. Upgrade to continue the conversation.
L1525:              </Text>
L1526:              {daysUntilReset !== null && (
L1527:                <Text style={[styles.limitModalInfo, { color: subtleText }]}>
L1528:                  Resets in about {daysUntilReset} day{daysUntilReset === 1 ? '' : 's'}.
L1529:                </Text>
L1530:              )}
L1531:              <View style={styles.limitModalActions}>
L1532:                <ThemedButton title="Later" variant="secondary" onPress={handleCloseLimitModal} />
L1533:                <ThemedButton title="Upgrade" onPress={handleUpgrade} />
L1534:              </View>
L1535:            </Pressable>
L1536:          </Pressable>
L1537:        </Modal>
L1538:
L1539:        <PiiApprovalModal
L1540:          visible={approveOpen}
L1541:          onClose={closeApprovalModal}
L1542:          preview={approvePreview}
L1543:          draftReq={approveDraftReq}
L1544:          piiSettings={piiSettings}
L1545:          isPreviewing={isPreviewing}
L1546:          isApproving={isApproving}
L1547:          isSending={isSendingApproved}
L1548:          errorMessage={approveError}
L1549:          onRepreview={handleRepreview}
L1550:          onApproveAndSend={handleApproveAndSend}
L1551:        />
L1552:
L1553:        <PiiSettingsModal
L1554:          visible={showPiiModal}
L1555:          onClose={() => setShowPiiModal(false)}
L1556:          settings={piiSettings}
L1557:          toggleSkipAll={toggleSkipAll}
L1558:          toggleEntity={toggleEntity}
L1559:          toggleRequireApproval={toggleRequireApproval}
L1560:        />
L1561:      </SafeAreaView>
L1562:    </GestureDetector>
L1563:  );
L1564:}
L1565:
L1566:const styles = StyleSheet.create({
L1567:  container: {
L1568:    flex: 1,
L1569:  },
L1570:  keyboardView: {
L1571:    flex: 1,
L1572:  },
L1573:  header: {
L1574:    flexDirection: 'row',
L1575:    justifyContent: 'space-between',
L1576:    alignItems: 'center',
L1577:    paddingHorizontal: 16,
L1578:    paddingVertical: 12,
L1579:    borderBottomWidth: 1,
L1580:  },
L1581:  headerLeft: {
L1582:    flexDirection: 'row',
L1583:    alignItems: 'center',
L1584:    gap: 8,
L1585:  },
L1586:  menuButton: {
L1587:    padding: 6,
L1588:    marginRight: 6,
L1589:    marginLeft: -4,
L1590:  },
L1591:  headerIconButton: {
L1592:    padding: 8,
L1593:    marginLeft: -6,
L1594:  },
L1595:  headerRight: {
L1596:    flexDirection: 'row',
L1597:    alignItems: 'center',
L1598:    gap: 12,
L1599:  },
L1600:  iconButton: {
L1601:    padding: 8,
L1602:  },
L1603:  messagesContainer: {
L1604:    flex: 1,
L1605:  },
L1606:  messagesWrapper: {
L1607:    flex: 1,
L1608:  },
L1609:  messagesContent: {
L1610:    flexGrow: 1,
L1611:    paddingVertical: 16,
L1612:  },
L1613:  scrollToBottomButton: {
L1614:    position: 'absolute',
L1615:    right: 16,
L1616:    bottom: 16,
L1617:    paddingHorizontal: 14,
L1618:    paddingVertical: 10,
L1619:    borderRadius: 999,
L1620:    shadowColor: '#000',
L1621:    shadowOpacity: 0.15,
L1622:    shadowOffset: { width: 0, height: 2 },
L1623:    shadowRadius: 4,
L1624:    elevation: 4,
L1625:  },
L1626:  scrollToBottomText: {
L1627:    color: '#FFFFFF',
L1628:    fontSize: 13,
L1629:    fontWeight: '600',
L1630:  },
L1631:  inputWrapper: {
L1632:    padding: 16,
L1633:    paddingBottom: Platform.OS === 'ios' ? 8 : 16,
L1634:  },
L1635:  editingBanner: {
L1636:    flexDirection: 'row',
L1637:    alignItems: 'center',
L1638:    justifyContent: 'space-between',
L1639:    padding: 12,
L1640:    borderRadius: 12,
L1641:    borderWidth: 1,
L1642:    marginBottom: 12,
L1643:    gap: 12,
L1644:  },
L1645:  editingTextContainer: {
L1646:    flex: 1,
L1647:    gap: 2,
L1648:  },
L1649:  editingLabel: {
L1650:    fontSize: 14,
L1651:    fontWeight: '600',
L1652:  },
L1653:  editingPreview: {
L1654:    fontSize: 12,
L1655:  },
L1656:  editingCancelButton: {
L1657:    paddingHorizontal: 8,
L1658:    paddingVertical: 6,
L1659:  },
L1660:  editingCancelText: {
L1661:    fontSize: 12,
L1662:    fontWeight: '600',
L1663:  },
L1664:  modalOverlay: {
L1665:    flex: 1,
L1666:    backgroundColor: 'rgba(0, 0, 0, 0.4)',
L1667:    justifyContent: 'center',
L1668:    alignItems: 'center',
L1669:    paddingHorizontal: 24,
L1670:  },
L1671:  limitModalContent: {
L1672:    width: '100%',
L1673:    borderRadius: 16,
L1674:    padding: 20,
L1675:    borderWidth: 1,
L1676:    gap: 16,
L1677:  },
L1678:  limitModalTitle: {
L1679:    fontSize: 18,
L1680:    fontWeight: '600',
L1681:  },
L1682:  limitModalSubtitle: {
L1683:    fontSize: 14,
L1684:    lineHeight: 20,
L1685:  },
L1686:  limitModalInfo: {
L1687:    fontSize: 12,
L1688:    lineHeight: 16,
L1689:  },
L1690:  limitModalActions: {
L1691:    flexDirection: 'row',
L1692:    gap: 12,
L1693:  },
L1694:  promptStatusText: {
L1695:    marginTop: 8,
L1696:    fontSize: 12,
L1697:    textAlign: 'center',
L1698:  },
L1699:});
L1700:
```
