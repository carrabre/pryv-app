import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import type { Server } from 'node:http';
import { buildRouter } from '../src/routes.ts';
import { getChat, getJobByRequestId } from '../src/state.ts';

const startServer = async (): Promise<{ server: Server; baseUrl: string }> => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(buildRouter());

  const server = await new Promise<Server>((resolve) => {
    const nextServer = app.listen(0, '127.0.0.1', () => resolve(nextServer));
  });

  const address = server.address();
  assert.ok(address && typeof address === 'object' && 'port' in address);

  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
};

const closeServer = async (server: Server) => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
};

test('POST /prompt with Prefer: respond-async persists user input immediately and final output via GET /chat', async () => {
  const { server, baseUrl } = await startServer();

  try {
    const userId = randomUUID().replace(/-/g, '').slice(0, 32);
    const chatId = `chat-${randomUUID()}`;
    const messageId = `msg-${randomUUID()}`;
    const requestId = `req-${randomUUID()}`;

    const promptResponse = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Prefer': 'respond-async',
        'X-Request-Id': requestId,
      },
      body: JSON.stringify({
        userId,
        chatId,
        modelId: 'gpt-5.5',
        reasoning: {
          effort: 'medium',
        },
        provider: 'openai',
        message: {
          id: messageId,
          role: 'user',
          content: 'Cold-start async regression test',
          createdAt: Date.now(),
        },
      }),
    });

    assert.equal(promptResponse.status, 202);
    const promptPayload = await promptResponse.json();
    assert.equal(promptPayload.accepted, true);
    assert.equal(promptPayload.chatId, chatId);
    assert.equal(promptPayload.requestId, requestId);
    assert.equal(promptPayload.userMessageId, messageId);
    assert.equal(promptPayload.privacyMode, 'legacy_plaintext');
    assert.ok(typeof promptPayload.jobId === 'string' && promptPayload.jobId.length > 0);
    assert.ok(
      typeof promptPayload.assistantMessageId === 'string' &&
        promptPayload.assistantMessageId.length > 0
    );

    const chatAfterAccept = await getChat(userId, chatId);
    assert.ok(chatAfterAccept);
    assert.equal(chatAfterAccept?.messages.length, 1);
    assert.equal(chatAfterAccept?.messages[0]?.id, messageId);
    assert.equal(chatAfterAccept?.messages[0]?.role, 'user');

    let finalChatPayload: any = null;
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const chatResponse = await fetch(
        `${baseUrl}/chat?userId=${encodeURIComponent(userId)}&chatId=${encodeURIComponent(chatId)}`,
        {
          headers: {
            'X-Request-Id': requestId,
          },
        }
      );
      assert.equal(chatResponse.status, 200);
      finalChatPayload = await chatResponse.json();

      if (
        Array.isArray(finalChatPayload?.messages) &&
        finalChatPayload.messages.some(
          (message: any) =>
            message?.role === 'assistant' &&
            typeof message?.content === 'string' &&
            message.content.length > 0
        )
      ) {
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    assert.ok(finalChatPayload);
    assert.equal(Array.isArray(finalChatPayload.messages), true);
    assert.equal(finalChatPayload.messages[0]?.id, messageId);
    assert.equal(finalChatPayload.messages[0]?.role, 'user');
    assert.ok(
      finalChatPayload.messages.some(
        (message: any) =>
          message?.id === promptPayload.assistantMessageId &&
          message?.role === 'assistant' &&
          typeof message?.content === 'string' &&
          message.content.includes('reasoning.effort: medium')
      )
    );
  } finally {
    await closeServer(server);
  }
});

test('POST /prompt accepts encrypted chat AI only when labeled confidential_compute', async () => {
  const { server, baseUrl } = await startServer();

  try {
    const userId = randomUUID().replace(/-/g, '').slice(0, 32);
    const chatId = `chat-${randomUUID()}`;
    const messageId = `msg-${randomUUID()}`;
    const requestId = `req-${randomUUID()}`;

    const promptResponse = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Prefer': 'respond-async',
        'X-Request-Id': requestId,
      },
      body: JSON.stringify({
        userId,
        chatId,
        encryptedChatV2: true,
        privacyMode: 'confidential_compute',
        resultEncryption: { version: 1, algorithm: 'xchacha20poly1305', key: randomBytes(32).toString('base64url') },
        chatPiiParameters: { PERSON_1: 'fixture-private-value' },
        modelId: 'gpt-5.5',
        provider: 'openai',
        message: {
          id: messageId,
          role: 'user',
          content: 'Confidential compute mobile smoke test',
          createdAt: Date.now(),
        },
      }),
    });

    assert.equal(promptResponse.status, 202);
    const accepted = await promptResponse.json();
    assert.equal(accepted.accepted, true);
    assert.equal(accepted.encryptedChatV2, true);
    assert.equal(accepted.privacyMode, 'confidential_compute');
    assert.deepEqual(accepted.piiParameters, {});

    const chatAfterAccept = await getChat(userId, chatId);
    assert.equal(chatAfterAccept?.messages.length ?? 0, 0);

    const jobResponse = await fetch(
      `${baseUrl}/prompt/jobs/${encodeURIComponent(accepted.jobId)}?userId=${encodeURIComponent(userId)}`,
      {
        headers: {
          'X-Request-Id': `status-${randomUUID()}`,
        },
      }
    );
    assert.equal(jobResponse.status, 200);
    const jobPayload = await jobResponse.json();
    assert.equal(jobPayload.encryptedChatV2, true);
    assert.equal(jobPayload.privacyMode, 'confidential_compute');
    assert.deepEqual(jobPayload.piiParameters, {});
  } finally {
    await closeServer(server);
  }
});

test('encrypted async prompts require a result key before job creation', async () => {
  const { server, baseUrl } = await startServer();
  try {
    const userId = randomUUID();
    for (const query of ['', '?noStream=1']) {
      const requestId = randomUUID();
      const response = await fetch(baseUrl + '/prompt' + query, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId,
          ...(query ? {} : { Prefer: 'respond-async' }) },
        body: JSON.stringify({ userId, chatId: randomUUID(), modelId: 'gpt-5.5', encryptedChatV2: true,
          privacyMode: 'confidential_compute', message: { content: 'test' } }),
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, 'RESULT_ENCRYPTION_REQUIRED_FOR_ASYNC');
      assert.ok(!await getJobByRequestId(userId, requestId));
    }
  } finally {
    await closeServer(server);
  }
});

test('POST /prompt rejects encrypted chat prompt requests without an explicit privacy mode', async () => {
  const { server, baseUrl } = await startServer();

  try {
    const promptResponse = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Prefer': 'respond-async',
        'X-Request-Id': `req-${randomUUID()}`,
      },
      body: JSON.stringify({
        userId: randomUUID().replace(/-/g, '').slice(0, 32),
        chatId: `chat-${randomUUID()}`,
        encryptedChatV2: true,
        modelId: 'gpt-5.5',
        provider: 'openai',
        message: {
          id: `msg-${randomUUID()}`,
          role: 'user',
          content: 'Unlabeled encrypted prompt',
          createdAt: Date.now(),
        },
      }),
    });

    assert.equal(promptResponse.status, 400);
    const body = await promptResponse.json();
    assert.equal(body.code, 'PROMPT_PRIVACY_MODE_REQUIRED');
  } finally {
    await closeServer(server);
  }
});

test('POST /prompt rejects strict E2EE private archive mode', async () => {
  const { server, baseUrl } = await startServer();

  try {
    const userId = randomUUID().replace(/-/g, '').slice(0, 32);
    const chatId = `chat-${randomUUID()}`;
    const sentinel = `private-archive-${randomUUID()}`;

    const promptResponse = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Prefer': 'respond-async',
        'X-Request-Id': `req-${randomUUID()}`,
      },
      body: JSON.stringify({
        userId,
        chatId,
        encryptedChatV2: true,
        privacyMode: 'e2ee_private_archive',
        modelId: 'gpt-5.5',
        provider: 'openai',
        message: {
          id: `msg-${randomUUID()}`,
          role: 'user',
          content: sentinel,
          createdAt: Date.now(),
        },
      }),
    });

    assert.equal(promptResponse.status, 409);
    const body = await promptResponse.json();
    assert.equal(body.code, 'E2EE_PROMPT_UNSUPPORTED');
    const chatAfterReject = await getChat(userId, chatId);
    assert.equal(chatAfterReject?.messages.length ?? 0, 0);
  } finally {
    await closeServer(server);
  }
});

test('POST /prompt accepts legacy gpt-5.4-pro requests and normalizes them to GPT-6.2 Sol high reasoning', async () => {
  const { server, baseUrl } = await startServer();

  try {
    const userId = randomUUID().replace(/-/g, '').slice(0, 32);
    const chatId = `chat-${randomUUID()}`;
    const messageId = `msg-${randomUUID()}`;

    const promptResponse = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Prefer': 'respond-async',
        'X-Request-Id': `req-${randomUUID()}`,
      },
      body: JSON.stringify({
        userId,
        chatId,
        modelId: 'gpt-5.4-pro',
        provider: 'openai',
        message: {
          id: messageId,
          role: 'user',
          content: 'Legacy model alias test',
          createdAt: Date.now(),
        },
      }),
    });

    assert.equal(promptResponse.status, 202);
    const accepted = await promptResponse.json();
    assert.equal(typeof accepted.jobId, 'string');

    let finalChatPayload: any = null;
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const chatResponse = await fetch(
        `${baseUrl}/chat?userId=${encodeURIComponent(userId)}&chatId=${encodeURIComponent(chatId)}`,
        {
          headers: {
            'X-Request-Id': `status-${randomUUID()}`,
          },
        }
      );
      assert.equal(chatResponse.status, 200);
      finalChatPayload = await chatResponse.json();
      if (
        Array.isArray(finalChatPayload?.messages) &&
        finalChatPayload.messages.some(
          (message: any) =>
            message?.role === 'assistant' &&
            typeof message?.content === 'string' &&
            message.content.includes('modelId: gpt-6.2-sol') &&
            message.content.includes('reasoning.effort: high')
        )
      ) {
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    assert.ok(finalChatPayload);
    assert.ok(
      finalChatPayload.messages.some(
        (message: any) =>
          message?.role === 'assistant' &&
          typeof message?.content === 'string' &&
          message.content.includes('modelId: gpt-6.2-sol') &&
          message.content.includes('reasoning.effort: high')
      )
    );
  } finally {
    await closeServer(server);
  }
});

test('pending prompts can be recovered by request id and job id after async accept', async () => {
  const { server, baseUrl } = await startServer();

  try {
    const userId = randomUUID().replace(/-/g, '').slice(0, 32);
    const chatId = `chat-${randomUUID()}`;
    const messageId = `msg-${randomUUID()}`;
    const requestId = `req-${randomUUID()}`;

    const promptResponse = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Prefer': 'respond-async',
        'X-Request-Id': requestId,
      },
      body: JSON.stringify({
        userId,
        chatId,
        modelId: 'gpt-5.5',
        provider: 'openai',
        message: {
          id: messageId,
          role: 'user',
          content: 'Resume me after relaunch',
          createdAt: Date.now(),
        },
      }),
    });

    assert.equal(promptResponse.status, 202);
    const accepted = await promptResponse.json();
    assert.equal(typeof accepted.jobId, 'string');
    assert.equal(typeof accepted.assistantMessageId, 'string');

    const byRequestResponse = await fetch(
      `${baseUrl}/prompt/requests/${encodeURIComponent(requestId)}?userId=${encodeURIComponent(userId)}`,
      {
        headers: {
          'X-Request-Id': `lookup-${randomUUID()}`,
        },
      }
    );

    assert.equal(byRequestResponse.status, 200);
    const byRequestPayload = await byRequestResponse.json();
    assert.equal(byRequestPayload.jobId, accepted.jobId);
    assert.equal(byRequestPayload.requestId, requestId);
    assert.equal(byRequestPayload.chatId, chatId);
    assert.equal(byRequestPayload.userId, userId);
    assert.equal(byRequestPayload.assistantMessageId, accepted.assistantMessageId);
    assert.ok(['queued', 'running', 'completed'].includes(byRequestPayload.status));

    let byJobPayload: any = null;
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const byJobResponse = await fetch(
        `${baseUrl}/prompt/jobs/${encodeURIComponent(accepted.jobId)}?userId=${encodeURIComponent(userId)}`,
        {
          headers: {
            'X-Request-Id': `status-${randomUUID()}`,
          },
        }
      );

      assert.equal(byJobResponse.status, 200);
      byJobPayload = await byJobResponse.json();
      if (byJobPayload.status === 'completed') {
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    assert.ok(byJobPayload);
    assert.equal(byJobPayload.jobId, accepted.jobId);
    assert.equal(byJobPayload.requestId, requestId);
    assert.equal(byJobPayload.chatId, chatId);
    assert.equal(byJobPayload.status, 'completed');
    assert.ok(typeof byJobPayload.output === 'string' && byJobPayload.output.length > 0);
    assert.equal(byJobPayload.outputLength, byJobPayload.output.length);
  } finally {
    await closeServer(server);
  }
});
