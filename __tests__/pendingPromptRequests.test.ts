jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

import {
  getLatestPendingPromptRequest,
  getPendingPromptRequestForChat,
  mergePendingPromptRequest,
  normalizePendingPromptRequest,
} from '@/utils/pendingPromptRequests';

describe('pendingPromptRequests', () => {
  it('normalizes persisted records and rejects invalid entries', () => {
    expect(
      normalizePendingPromptRequest({
        requestId: 'req-1',
        userId: 'user-1',
        chatId: 'chat-1',
        startedAt: '100',
        updatedAt: '200',
        status: 'reconnecting',
      })
    ).toEqual({
      requestId: 'req-1',
      userId: 'user-1',
      chatId: 'chat-1',
      startedAt: 100,
      updatedAt: 200,
      status: 'reconnecting',
      retryCount: 0,
    });

    expect(normalizePendingPromptRequest({ requestId: 'missing-fields' })).toBeNull();
  });

  it('selects the latest recoverable request for a chat and user', () => {
    const requests = [
      {
        requestId: 'req-old',
        userId: 'user-1',
        chatId: 'chat-1',
        startedAt: 100,
        updatedAt: 200,
        status: 'submitted' as const,
        retryCount: 0,
      },
      {
        requestId: 'req-latest',
        userId: 'user-1',
        chatId: 'chat-1',
        startedAt: 300,
        updatedAt: 400,
        status: 'reconnecting' as const,
        retryCount: 1,
      },
      {
        requestId: 'req-failed',
        userId: 'user-1',
        chatId: 'chat-1',
        startedAt: 500,
        updatedAt: 600,
        status: 'failed' as const,
        retryCount: 2,
      },
    ];

    expect(getPendingPromptRequestForChat(requests, 'user-1', 'chat-1')?.requestId).toBe(
      'req-latest'
    );
    expect(
      getPendingPromptRequestForChat(requests, 'user-1', 'chat-1', {
        includeFailed: true,
      })?.requestId
    ).toBe('req-failed');
  });

  it('selects the latest request across chats for a user', () => {
    const requests = [
      {
        requestId: 'req-1',
        userId: 'user-1',
        chatId: 'chat-1',
        startedAt: 100,
        updatedAt: 200,
        status: 'submitted' as const,
        retryCount: 0,
      },
      {
        requestId: 'req-2',
        userId: 'user-1',
        chatId: 'chat-2',
        startedAt: 300,
        updatedAt: 450,
        status: 'accepted' as const,
        retryCount: 0,
      },
      {
        requestId: 'req-3',
        userId: 'user-2',
        chatId: 'chat-3',
        startedAt: 400,
        updatedAt: 500,
        status: 'streaming' as const,
        retryCount: 0,
      },
    ];

    expect(getLatestPendingPromptRequest(requests, 'user-1')?.requestId).toBe('req-2');
    expect(getLatestPendingPromptRequest(requests, 'user-2')?.requestId).toBe('req-3');
  });

  it('merges updates without losing immutable identity fields', () => {
    const merged = mergePendingPromptRequest(
      {
        requestId: 'req-1',
        userId: 'user-1',
        chatId: 'chat-1',
        startedAt: 100,
        updatedAt: 200,
        status: 'submitted',
        retryCount: 0,
      },
      {
        requestId: 'req-1',
        userId: 'user-1',
        chatId: 'chat-1',
        startedAt: 100,
        status: 'streaming',
        jobId: 'job-1',
        assistantMessageId: 'assistant-1',
      }
    );

    expect(merged.requestId).toBe('req-1');
    expect(merged.userId).toBe('user-1');
    expect(merged.chatId).toBe('chat-1');
    expect(merged.startedAt).toBe(100);
    expect(merged.status).toBe('streaming');
    expect(merged.jobId).toBe('job-1');
    expect(merged.assistantMessageId).toBe('assistant-1');
    expect(merged.updatedAt).toBeGreaterThanOrEqual(200);
  });

  it('preserves encrypted recovery and replay metadata', () => {
    const normalized = normalizePendingPromptRequest({
      requestId: 'req-encrypted',
      userId: 'user-1',
      chatId: 'chat-1',
      startedAt: 100,
      updatedAt: 200,
      status: 'accepted',
      requestMode: 'async',
      resultEncryptionKey: 'result-key',
      replayEnvelope: {
        version: 1,
        algorithm: 'xchacha20poly1305',
        nonce: 'nonce',
        ciphertext: 'ciphertext',
        aad: 'aad',
      },
    });

    expect(normalized?.requestMode).toBe('async');
    expect(normalized?.resultEncryptionKey).toBe('result-key');
    expect(normalized?.replayEnvelope?.algorithm).toBe('xchacha20poly1305');
  });

  it('keeps the key_id that sealed the prompt and its ts, and drops malformed ones', () => {
    const base = { requestId: 'req-sealed', userId: 'user-1', chatId: 'chat-1', startedAt: 100, updatedAt: 200, status: 'reconnecting' as const };
    const kept = mergePendingPromptRequest(normalizePendingPromptRequest(base)!, { ...base, promptKeyId: 'ab'.repeat(8), promptTs: 1766000000123 });
    expect(kept).toMatchObject({ promptKeyId: 'ab'.repeat(8), promptTs: 1766000000123 });
    // A later patch without them keeps them.
    expect(mergePendingPromptRequest(kept, { ...base, status: 'failed' })).toMatchObject({ promptKeyId: 'ab'.repeat(8), promptTs: 1766000000123 });
    expect(normalizePendingPromptRequest({ ...base, promptKeyId: 'not hex', promptTs: -1 })).not.toHaveProperty('promptKeyId');
    expect(normalizePendingPromptRequest({ ...base, promptKeyId: 'not hex', promptTs: -1 })).not.toHaveProperty('promptTs');
  });
});
