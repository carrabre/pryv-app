import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { useChat, type UseChatReturn } from '@/hooks/useChat';
import { buildAuthMessage } from '@/utils/api';

const mockStreamNdjson = jest.fn();
let mockGeneratedIdCounter = 0;
let mockGeneratedUuidCounter = 0;

jest.mock('@/utils/ndjson', () => ({
  streamNdjson: (...args: unknown[]) => mockStreamNdjson(...args),
  isRecoverableNdjsonTransportError: (error: unknown) =>
    Boolean(
      error &&
        typeof error === 'object' &&
        (error as { name?: string }).name === 'NdjsonTransportError' &&
        (error as { recoverable?: boolean }).recoverable === true
    ),
}));

jest.mock('@/utils/haptics', () => ({
  hapticError: jest.fn(),
  hapticHeavy: jest.fn(),
  hapticLight: jest.fn(),
  hapticMedium: jest.fn(),
}));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn(
    (path: string) => `https://api.example.com/${path.replace(/^\/+/, '')}`
  ),
  MAX_VIDEO_FILES: 1,
  MAX_VISION_IMAGES: 5,
}));

jest.mock('@/utils/api', () => ({
  buildApiHeaders: jest.fn(() => ({ 'Content-Type': 'application/json' })),
  buildAuthMessage: jest.fn((action: string) => `auth:${action}`),
  buildWalletAuthHeaders: jest.fn(() => ({ 'x-auth-sig': 'sig' })),
  generateId: jest.fn(() => `generated-id-${++mockGeneratedIdCounter}`),
  generateUuid: jest.fn(() => `generated-uuid-${++mockGeneratedUuidCounter}`),
}));

jest.mock('@/providers/AccountProvider', () => ({
  useAccount: () => ({
    user: { encryptedChatV2Enabled: false },
    isEncryptedChatWalletSupported: true,
  }),
}));

describe('useChat stop behavior', () => {
  let originalFetch: typeof global.fetch | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockGeneratedIdCounter = 0;
    mockGeneratedUuidCounter = 0;
    originalFetch = global.fetch;
  });

  afterEach(() => {
    jest.useRealTimers();
    if (originalFetch) {
      global.fetch = originalFetch;
    } else {
      delete (global as { fetch?: typeof global.fetch }).fetch;
    }
  });

  it('keeps the streamed partial assistant text when the request is stopped', async () => {
    mockStreamNdjson.mockImplementation((_url: string, init?: RequestInit) =>
      (async function* () {
        yield { w: ['Hello'] };

        await new Promise<never>((_, reject) => {
          const abort = () => {
            const error = new Error('Aborted');
            error.name = 'AbortError';
            reject(error);
          };

          if (init?.signal?.aborted) {
            abort();
            return;
          }

          init?.signal?.addEventListener('abort', abort, { once: true });
        });
      })()
    );

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    const prompt = latest!.buildPromptRequest('Test prompt');
    let sendPromise: Promise<unknown>;

    await act(async () => {
      sendPromise = latest!.sendPromptRequest({
        promptPayload: { ...prompt.promptPayload, piiDraftId: 'draft', piiApprovalToken: 'approved' },
        userMessage: prompt.userMessage,
      });

      jest.advanceTimersByTime(100);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latest!.status).toBe('streaming');
    expect(latest!.dataStream?.content).toBe('Hello');

    await act(async () => {
      latest!.stop();
      await sendPromise!;
    });

    expect(latest!.status).toBe('ready');
    expect(latest!.dataStream).toBeNull();
    expect(latest!.messages).toHaveLength(2);
    expect(latest!.messages[0]).toMatchObject({
      role: 'user',
      content: 'Test prompt',
    });
    expect(latest!.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Hello',
      metadata: {
        stoppedEarly: true,
      },
    });
  });

  it('returns pending_recovery for a non-user abort that still needs reconcile', async () => {
    const abortError = Object.assign(new Error('Request aborted'), {
      name: 'AbortError',
    });

    mockStreamNdjson.mockImplementation((url: string) => {
      if (url === 'https://api.example.com/prompt') {
        return (async function* () {
          throw abortError;
        })();
      }

      throw new Error(`Unexpected stream URL: ${url}`);
    });

    global.fetch = jest.fn().mockRejectedValue(new Error('lookup failed')) as typeof global.fetch;

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    const prompt = latest!.buildPromptRequest('Test prompt');
    let result: Awaited<ReturnType<UseChatReturn['sendPromptRequest']>> | undefined;

    await act(async () => {
      const sendPromise = latest!.sendPromptRequest({
        promptPayload: { ...prompt.promptPayload, piiDraftId: 'draft', piiApprovalToken: 'approved' },
        userMessage: prompt.userMessage,
      });

      jest.advanceTimersByTime(100);
      await Promise.resolve();
      await Promise.resolve();
      result = await sendPromise;
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/prompt/requests/'),
      expect.objectContaining({ method: 'GET' })
    );
    expect(result).toMatchObject({
      mode: 'pending_recovery',
      requestId: 'generated-uuid-2',
      chatId: 'generated-id-1',
    });
    expect(latest!.status).toBe('ready');
    expect(latest!.dataStream).toBeNull();
    expect(latest!.messages).toHaveLength(1);
    expect(latest!.messages[0]).toMatchObject({
      role: 'user',
      content: 'Test prompt',
    });
  });

  it('returns pending_recovery for a recoverable transport drop that still needs reconcile', async () => {
    const transportError = Object.assign(new Error('Network request failed'), {
      name: 'NdjsonTransportError',
      kind: 'network',
      status: 0,
      statusText: '',
      responseTextLength: 0,
      hadData: false,
      recoverable: true,
    });

    mockStreamNdjson.mockImplementation((url: string) => {
      if (url === 'https://api.example.com/prompt') {
        return (async function* () {
          throw transportError;
        })();
      }

      throw new Error(`Unexpected stream URL: ${url}`);
    });

    global.fetch = jest.fn().mockRejectedValue(new Error('lookup failed')) as typeof global.fetch;

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    const prompt = latest!.buildPromptRequest('Test prompt');
    let result: Awaited<ReturnType<UseChatReturn['sendPromptRequest']>> | undefined;

    await act(async () => {
      const sendPromise = latest!.sendPromptRequest({
        promptPayload: { ...prompt.promptPayload, piiDraftId: 'draft', piiApprovalToken: 'approved' },
        userMessage: prompt.userMessage,
      });

      jest.advanceTimersByTime(100);
      await Promise.resolve();
      await Promise.resolve();
      result = await sendPromise;
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/prompt/requests/'),
      expect.objectContaining({ method: 'GET' })
    );
    expect(result).toMatchObject({
      mode: 'pending_recovery',
      requestId: 'generated-uuid-2',
      chatId: 'generated-id-1',
    });
    expect(latest!.status).toBe('ready');
    expect(latest!.dataStream).toBeNull();
    expect(latest!.messages).toHaveLength(1);
    expect(latest!.messages[0]).toMatchObject({
      role: 'user',
      content: 'Test prompt',
    });
  });

  it('resumes a recoverable pre-first-byte disconnect and keeps rendering tokens as they arrive', async () => {
    const transportError = Object.assign(new Error('Network request failed'), {
      name: 'NdjsonTransportError',
      kind: 'network',
      status: 0,
      statusText: '',
      responseTextLength: 0,
      hadData: false,
      recoverable: true,
    });
    let releaseCompletion: (() => void) | null = null;

    mockStreamNdjson.mockImplementation((url: string) => {
      if (url === 'https://api.example.com/prompt') {
        return (async function* () {
          throw transportError;
        })();
      }

      if (url === 'https://api.example.com/prompt/jobs/job-1/stream?userId=' + 'a'.repeat(64)) {
        return (async function* () {
          yield { w: ['Hello'] };
          await new Promise<void>((resolve) => {
            releaseCompletion = resolve;
          });
          yield { w: ['world'] };
          yield {
            complete: true,
            assistantMessage: {
              id: 'assistant-1',
              content: 'Hello world',
              createdAt: 456,
            },
          };
        })();
      }

      throw new Error(`Unexpected stream URL: ${url}`);
    });

    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify({
          jobId: 'job-1',
          requestId: 'generated-uuid-2',
          userId: 'a'.repeat(64),
          chatId: 'generated-id-1',
          status: 'running',
          assistantMessageId: 'assistant-1',
          output: '',
          createdAt: 123,
          updatedAt: 234,
        }),
    } as Response);

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    const prompt = latest!.buildPromptRequest('Test prompt');
    let sendPromise: Promise<unknown>;

    await act(async () => {
      sendPromise = latest!.sendPromptRequest({
        promptPayload: { ...prompt.promptPayload, piiDraftId: 'draft', piiApprovalToken: 'approved' },
        userMessage: prompt.userMessage,
      });

      jest.advanceTimersByTime(100);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/prompt/requests/'),
      expect.objectContaining({ method: 'GET' })
    );
    expect(latest!.status).toBe('streaming');
    expect(latest!.dataStream?.content).toBe('Hello');

    await act(async () => {
      releaseCompletion?.();
      await Promise.resolve();
      await Promise.resolve();
      await sendPromise!;
    });

    expect(latest!.status).toBe('ready');
    expect(latest!.dataStream).toBeNull();
    expect(latest!.messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'Hello world',
    });
  });

  it('resumePendingRequest resumes a running job stream without adding a second user message', async () => {
    let releaseCompletion: (() => void) | null = null;
    const signMessage = jest.fn(async () => 'sig');

    mockStreamNdjson.mockImplementation((url: string) => {
      if (url === 'https://api.example.com/prompt/jobs/job-1/stream?userId=' + 'a'.repeat(64)) {
        return (async function* () {
          yield { w: ['Hello'] };
          await new Promise<void>((resolve) => {
            releaseCompletion = resolve;
          });
          yield { w: ['world'] };
          yield {
            complete: true,
            assistantMessage: {
              id: 'assistant-1',
              content: 'Hello world',
              createdAt: 456,
            },
          };
        })();
      }

      throw new Error(`Unexpected stream URL: ${url}`);
    });

    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify({
          jobId: 'job-1',
          requestId: 'req-1',
          userId: 'a'.repeat(64),
          chatId: 'generated-id-1',
          status: 'running',
          assistantMessageId: 'assistant-1',
          output: '',
          createdAt: 123,
          updatedAt: 234,
        }),
    } as Response);

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage,
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    let resumePromise: Promise<unknown>;
    await act(async () => {
      resumePromise = latest!.resumePendingRequest({
        requestId: 'req-1',
        chatId: latest!.chatId,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/prompt/requests/req-1'),
      expect.objectContaining({ method: 'GET' })
    );
    expect(buildAuthMessage).toHaveBeenCalledWith('prompt');
    expect(buildAuthMessage).not.toHaveBeenCalledWith('prompt_job_read');
    expect(signMessage).toHaveBeenCalledWith('auth:prompt');
    expect(latest!.status).toBe('streaming');
    expect(latest!.dataStream?.content).toBe('Hello');
    expect(latest!.messages).toHaveLength(0);

    await act(async () => {
      releaseCompletion?.();
      await Promise.resolve();
      await Promise.resolve();
      await resumePromise!;
    });

    expect(latest!.status).toBe('ready');
    expect(latest!.dataStream).toBeNull();
    expect(latest!.messages).toHaveLength(1);
    expect(latest!.messages[0]).toMatchObject({
      role: 'assistant',
      content: 'Hello world',
    });
  });

  it.each(['drops its connection', 'belongs to a chat the user leaves'])('keeps a running job pending when its stream %s', async (cause) => {
    let leave: (() => void) | null = null;
    mockStreamNdjson.mockImplementation(() => (async function* () {
      yield { w: ['Hello'] };
      if (cause === 'drops its connection') {
        throw Object.assign(new Error('Network request failed'), { name: 'NdjsonTransportError', hadData: true, recoverable: false });
      }
      leave!();
      yield { w: ['world'] };
    })());
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ jobId: 'job-1', requestId: 'req-1', userId: 'a'.repeat(64), chatId: 'generated-id-1', status: 'running' }),
    } as Response);

    let latest: UseChatReturn | null = null;
    function Harness() {
      latest = useChat({ userId: 'a'.repeat(64), walletAddress: '0xabc', signMessage: async () => 'sig' });
      return null;
    }
    await act(async () => {
      renderer.create(<Harness />);
    });
    leave = () => latest!.loadChat('another-chat', []);

    let result: unknown;
    await act(async () => {
      result = await latest!.resumePendingRequest({ requestId: 'req-1', chatId: latest!.chatId });
    });
    expect(result).toMatchObject({ kind: 'needs_reconcile', jobId: 'job-1' });
  });

  it.each([
    ['ends quietly for a canceled job, which has no encrypted result', { status: 'canceled', output: { bytes: 1024, preview: '' } }, 'ready'],
    ['does not leave the chat blocked by a completed job without its encrypted result', { status: 'completed', output: { bytes: 1024, preview: '' } }, 'error'],
  ])('resumePendingRequest %s', async (_name, job, status) => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ jobId: 'job-1', requestId: 'req-1', userId: 'a'.repeat(64), chatId: 'generated-id-1', ...job }),
    } as Response);
    let latest: UseChatReturn | null = null;
    function Harness() {
      latest = useChat({ userId: 'a'.repeat(64), walletAddress: '0xabc', signMessage: async () => 'sig' });
      return null;
    }
    await act(async () => {
      renderer.create(<Harness />);
    });
    const outcome = latest!.resumePendingRequest({ requestId: 'req-1', chatId: latest!.chatId, resultEncryptionKey: 'one-time-key' });
    await act(async () => {
      if (status === 'ready') await expect(outcome).resolves.toMatchObject({ kind: 'completed' });
      else await expect(outcome).rejects.toThrow('Encrypted result or recovery key is missing.');
    });
    expect(latest!.status).toBe(status);
    expect(latest!.messages).toEqual([]);
  });

  it.each([
    { error: 'Active subscription required.', code: 'SUBSCRIPTION_REQUIRED', subscription_required: true },
    { limit_reached: true, timeUntilReset: 1000 },
  ])('reports a prompt the server refused before running as not sent: %j', async (line) => {
    mockStreamNdjson.mockImplementation(() => (async function* () {
      yield line;
    })());
    let latest: UseChatReturn | null = null;
    function Harness() {
      latest = useChat({ userId: 'a'.repeat(64), walletAddress: '0xabc', signMessage: async () => 'sig' });
      return null;
    }
    await act(async () => {
      renderer.create(<Harness />);
    });
    const prompt = latest!.buildPromptRequest('Test prompt');
    let result: unknown;
    await act(async () => {
      const sending = latest!.sendPromptRequest({
        promptPayload: { ...prompt.promptPayload, piiDraftId: 'draft', piiApprovalToken: 'approved' },
        userMessage: prompt.userMessage,
      });
      await jest.advanceTimersByTimeAsync(100);
      result = await sending;
    });
    expect(result).toMatchObject({ mode: 'not_sent' });
  });

  it('resumePendingRequest finalizes immediately when the job snapshot is already completed', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify({
          jobId: 'job-1',
          requestId: 'req-1',
          userId: 'a'.repeat(64),
          chatId: 'generated-id-1',
          status: 'completed',
          assistantMessageId: 'assistant-1',
          output: 'Final answer',
          createdAt: 123,
          updatedAt: 234,
        }),
    } as Response);

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    let result: Awaited<ReturnType<UseChatReturn['resumePendingRequest']>>;
    await act(async () => {
      result = await latest!.resumePendingRequest({
        requestId: 'req-1',
        chatId: latest!.chatId,
      });
    });

    expect(result!).toMatchObject({
      kind: 'completed',
      requestId: 'req-1',
      jobId: 'job-1',
    });
    expect(mockStreamNdjson).not.toHaveBeenCalled();
    expect(latest!.status).toBe('ready');
    expect(latest!.messages).toHaveLength(1);
    expect(latest!.messages[0]).toMatchObject({
      role: 'assistant',
      content: 'Final answer',
    });
  });

  it('waits for async finish persistence before completed resume resolves', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify({
          jobId: 'job-1',
          requestId: 'req-1',
          userId: 'a'.repeat(64),
          chatId: 'generated-id-1',
          status: 'completed',
          assistantMessageId: 'assistant-1',
          output: 'Final answer',
          createdAt: 123,
          updatedAt: 234,
        }),
    } as Response);

    const submittedUserMessage = {
      id: 'user-1',
      role: 'user' as const,
      content: 'hello',
      createdAt: 100,
    };
    let resolveFinish: (() => void) | null = null;
    const finishPromise = new Promise<void>((resolve) => {
      resolveFinish = resolve;
    });
    const onFinish = jest.fn(() => finishPromise);
    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
        onFinish,
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    let resumePromise: Promise<Awaited<ReturnType<UseChatReturn['resumePendingRequest']>>>;
    await act(async () => {
      resumePromise = latest!.resumePendingRequest({
        requestId: 'req-1',
        chatId: latest!.chatId,
        submittedUserMessage,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onFinish).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'assistant-1', content: 'Final answer' }),
      expect.objectContaining({
        chatId: latest!.chatId,
        requestId: 'req-1',
        submittedUserMessage,
      })
    );

    let settled = false;
    resumePromise!.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    await act(async () => {
      resolveFinish?.();
      const result = await resumePromise!;
      expect(result).toMatchObject({ kind: 'completed', requestId: 'req-1' });
    });
    expect(settled).toBe(true);
  });

  it('resumePendingRequest returns a normalized failure when the recovered job has failed', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify({
          jobId: 'job-1',
          requestId: 'req-1',
          userId: 'a'.repeat(64),
          chatId: 'generated-id-1',
          status: 'failed',
          assistantMessageId: 'assistant-1',
          error: {
            code: 'UPSTREAM_GENERATION_FAILED',
            message: 'generation failed',
          },
          output: '',
          createdAt: 123,
          updatedAt: 234,
        }),
    } as Response);

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    let result: Awaited<ReturnType<UseChatReturn['resumePendingRequest']>>;
    await act(async () => {
      result = await latest!.resumePendingRequest({
        requestId: 'req-1',
        chatId: latest!.chatId,
      });
    });

    expect(result!).toMatchObject({
      kind: 'failed',
      requestId: 'req-1',
      jobId: 'job-1',
      failure: {
        userMessage: 'Generation failed. Please retry.',
        rawMessage: 'generation failed',
        code: 'UPSTREAM_GENERATION_FAILED',
      },
    });
    expect(latest!.status).toBe('error');
    expect(latest!.dataStream).toBeNull();
  });

  it('turns a failed recovered job snapshot into a normalized prompt failure', async () => {
    const transportError = Object.assign(new Error('Network request failed'), {
      name: 'NdjsonTransportError',
      kind: 'network',
      status: 0,
      statusText: '',
      responseTextLength: 0,
      hadData: false,
      recoverable: true,
    });

    mockStreamNdjson.mockImplementation((url: string) => {
      if (url === 'https://api.example.com/prompt') {
        return (async function* () {
          throw transportError;
        })();
      }

      throw new Error(`Unexpected stream URL: ${url}`);
    });

    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify({
          jobId: 'job-1',
          requestId: 'generated-uuid-2',
          userId: 'a'.repeat(64),
          chatId: 'generated-id-1',
          status: 'failed',
          assistantMessageId: 'assistant-1',
          error: {
            code: 'UPSTREAM_GENERATION_FAILED',
            message: 'generation failed',
          },
          output: '',
          createdAt: 123,
          updatedAt: 234,
        }),
    } as Response);

    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    const prompt = latest!.buildPromptRequest('Test prompt');
    let rejection: unknown;

    await act(async () => {
      try {
        const sendPromise = latest!.sendPromptRequest({
          promptPayload: { ...prompt.promptPayload, piiDraftId: 'draft', piiApprovalToken: 'approved' },
          userMessage: prompt.userMessage,
        });

        jest.advanceTimersByTime(100);
        await Promise.resolve();
        await Promise.resolve();
        await sendPromise;
      } catch (error) {
        rejection = error;
      }
    });

    expect(rejection).toMatchObject({
      name: 'PromptFailureError',
      userMessage: 'Generation failed. Please retry.',
      rawMessage: 'generation failed',
      code: 'UPSTREAM_GENERATION_FAILED',
      jobId: 'job-1',
    });
    expect(latest!.status).toBe('error');
    expect(latest!.dataStream).toBeNull();
  });

  it('includes csv attachments in prompt requests and uses the csv placeholder when needed', async () => {
    let latest: UseChatReturn | null = null;

    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    const prompt = latest!.buildPromptRequest('', {
      attachments: [
        {
          name: 'contacts.csv',
          type: 'csv',
          mimeType: 'text/csv',
          text: 'name,email\nAda,ada@example.com',
          rowCount: 2,
          columnCount: 2,
          delimiter: ',',
        },
      ],
    });

    expect(prompt.promptPayload.message.content).toBe('[csv attachment]');
    expect(prompt.promptPayload.privacyMode).toBe('confidential_compute');
    expect(prompt.promptPayload.csvs).toEqual([
      {
        fileName: 'table-1.csv',
        text: 'name,email\nAda,ada@example.com',
        rowCount: 2,
        columnCount: 2,
        delimiter: ',',
      },
    ]);
    expect(prompt.userMessage.attachments).toMatchObject([
      expect.objectContaining({
        type: 'csv',
        name: 'contacts.csv',
      }),
    ]);
  });

  it('sends POST /prompt/cancel when stopped after a second resume supersedes an earlier resume for the same requestId', async () => {
    const cancelCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let releaseFirstLookup!: () => void;
    let activeChatId = '';

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/prompt/cancel')) {
        cancelCalls.push({ url, body: JSON.parse(String(init?.body || '{}')) });
        return { ok: true, status: 200, text: async () => JSON.stringify({ canceled: true }) } as Response;
      }
      if (url.includes('/prompt/requests/')) {
        await new Promise<void>((resolve) => {
          releaseFirstLookup = resolve;
        });
        throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      }
      if (url.includes('/prompt/jobs/job-42')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              jobId: 'job-42',
              requestId: 'req-same',
              userId: 'a'.repeat(64),
              chatId: activeChatId,
              status: 'running',
            }),
        } as Response;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    mockStreamNdjson.mockImplementation((_url: string, init?: RequestInit) =>
      (async function* () {
        yield { w: ['Slow'] };
        await new Promise<never>((_, reject) => {
          const abort = () => {
            const error = new Error('Aborted');
            error.name = 'AbortError';
            reject(error);
          };
          if (init?.signal?.aborted) {
            abort();
            return;
          }
          init?.signal?.addEventListener('abort', abort, { once: true });
        });
      })()
    );

    let latest: UseChatReturn | null = null;
    function Harness() {
      latest = useChat({
        userId: 'a'.repeat(64),
        walletAddress: '0xabc',
        signMessage: async () => 'sig',
      });
      return null;
    }

    await act(async () => {
      renderer.create(<Harness />);
    });

    const chatId = latest!.chatId;
    activeChatId = chatId;
    let firstResume!: Promise<unknown>;
    let secondResume!: Promise<unknown>;

    await act(async () => {
      // First resume starts lookup by requestId, then second resume with jobId supersedes it.
      firstResume = latest!.resumePendingRequest({ requestId: 'req-same', chatId });
      await jest.advanceTimersByTimeAsync(200);
      secondResume = latest!.resumePendingRequest({ requestId: 'req-same', chatId, jobId: 'job-42' });
      // First resume unwinds after second resume has installed its own activePromptRef.
      releaseFirstLookup();
      await firstResume;
      await jest.advanceTimersByTimeAsync(200);
    });

    expect(latest!.status).toBe('streaming');

    await act(async () => {
      await latest!.stop();
      await secondResume;
    });

    expect(cancelCalls).toHaveLength(1);
    expect(cancelCalls[0].body).toMatchObject({
      requestId: 'req-same',
      jobId: 'job-42',
      chatId,
    });
  });
});
