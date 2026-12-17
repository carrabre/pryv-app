import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { buildRouter } from '../src/routes.ts';
import {
  appendMessage,
  createJob,
  getChat,
  getJob,
  getJobByRequestId,
  getOrCreateChat,
} from '../src/state.ts';
import { isValidExpoPushToken, sendExpoPush } from '../src/push.ts';

test('state maps ignore prototype keys and resolve jobs by request id', async () => {
  const userId = 'toString';
  const chatId = 'constructor';
  const chat = await getOrCreateChat(userId, chatId);
  assert.equal(chat.id, chatId);
  await appendMessage(userId, chatId, {
    id: 'msg-proto-1',
    role: 'user',
    content: 'hi',
    createdAt: Date.now(),
  });
  assert.equal((await getChat(userId, 'nonexistent')) ?? null, null);
  assert.equal((await getJob('toString')) ?? null, null);

  const job = await createJob({
    requestId: 'req-proto-1',
    userId,
    chatId,
  });
  const found = await getJobByRequestId(userId, 'req-proto-1');
  assert.equal(found?.id, job.id);
});

test('isValidExpoPushToken validates Expo token format and skips invalid recipients', async () => {
  assert.equal(isValidExpoPushToken('ExponentPushToken[abc_123-XYZ]'), true);
  assert.equal(isValidExpoPushToken('ExpoPushToken[abc123]'), true);
  assert.equal(isValidExpoPushToken('not-an-expo-token'), false);

  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return new Response('ok', { status: 200 });
  }) as typeof fetch;
  try {
    await sendExpoPush([
      {
        to: 'malicious-unvalidated-target',
        title: 't',
        body: 'b',
      },
    ]);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('router sets no-store, rejects invalid job/request ids, and enforces rate limits', async () => {
  const prevLimit = process.env.BACKEND_RATE_LIMIT_MAX;
  process.env.BACKEND_RATE_LIMIT_MAX = '2';

  const app = express();
  app.use(express.json());
  app.use(buildRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');

    const badJobRes = await fetch(`${baseUrl}/prompt/jobs/job..bad$id?userId=user-1234567890`);
    assert.equal(badJobRes.status, 400);

    const badReqRes = await fetch(`${baseUrl}/prompt/requests/req%20invalid?userId=user-1234567890`);
    assert.equal(badReqRes.status, 400);

    // Rate limit (limit=2) is already consumed twice by the two /prompt/* checks above.
    const limitedRes = await fetch(`${baseUrl}/chat-history?userId=user-1234567890`);
    assert.equal(limitedRes.status, 429);
    assert.ok(Number(limitedRes.headers.get('retry-after')) >= 1);
  } finally {
    if (prevLimit === undefined) {
      delete process.env.BACKEND_RATE_LIMIT_MAX;
    } else {
      process.env.BACKEND_RATE_LIMIT_MAX = prevLimit;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('POST /prompt accepts top-level reasoning_effort and rejects invalid effort tiers', async () => {
  const app = express();
  app.use(express.json());
  app.use(buildRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  try {
    const validRes = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'respond-async',
        'X-Request-Id': 'req-reasoning-effort-1',
      },
      body: JSON.stringify({
        userId: 'user-reasoning-12345',
        chatId: 'chat-reasoning-1',
        modelId: 'gpt-6.2-sol',
        reasoning_effort: 'high',
        message: {
          id: 'msg-reasoning-1',
          role: 'user',
          content: 'Test reasoning_effort',
        },
      }),
    });
    assert.equal(validRes.status, 202);

    const invalidRes = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Request-Id': 'req-reasoning-effort-2',
      },
      body: JSON.stringify({
        userId: 'user-reasoning-12345',
        chatId: 'chat-reasoning-2',
        modelId: 'gpt-6.2-sol',
        reasoning_effort: 'invalid-tier',
        message: {
          id: 'msg-reasoning-2',
          role: 'user',
          content: 'Invalid reasoning_effort',
        },
      }),
    });
    assert.equal(invalidRes.status, 400);
    const invalidJson = (await invalidRes.json()) as { code?: string };
    assert.equal(invalidJson.code, 'invalid_reasoning');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
