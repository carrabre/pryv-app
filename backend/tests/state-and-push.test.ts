import test from 'node:test';
import assert from 'node:assert/strict';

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
