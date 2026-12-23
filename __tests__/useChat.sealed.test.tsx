import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { useChat, type ChatMessage, type UseChatReturn } from '@/hooks/useChat';
import { createPromptResultEncryption, encryptPromptOutboxEnvelope, PROMPT_RESULT_AAD_PREFIX } from '@/lib/chat/encryptedV2';
import { notVerified } from '@/lib/sealed/bytes';

const mockStreamNdjson = jest.fn();
const mockStreamSealed = jest.fn();
const mockSealedFetch = jest.fn();
const mockAccount: { user: { encryptedChatV2Enabled: boolean; hasLegacyChats?: boolean }; isEncryptedChatWalletSupported: boolean } = {
  user: { encryptedChatV2Enabled: true },
  isEncryptedChatWalletSupported: true,
};

jest.mock('@/utils/ndjson', () => ({
  streamNdjson: (...args: unknown[]) => mockStreamNdjson(...args),
  isRecoverableNdjsonTransportError: () => false,
}));

jest.mock('@/lib/sealedTransport', () => ({
  streamSealedNdjson: (...args: unknown[]) => mockStreamSealed(...args),
  sealedTeeFetch: (...args: unknown[]) => mockSealedFetch(...args),
  isSealedReplayError: (error: { name?: string }) => error?.name === 'SealedReplayError',
  isSealedOutcomeUnknown: (error: { name?: string }) => error?.name === 'SealedOutcomeUnknownError',
}));

jest.mock('@/utils/haptics', () => ({ hapticError: jest.fn(), hapticHeavy: jest.fn(), hapticLight: jest.fn(), hapticMedium: jest.fn() }));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn((path: string) => `https://api.example.com/${path.replace(/^\/+/, '')}`),
  MAX_VIDEO_FILES: 1,
  MAX_VISION_IMAGES: 5,
}));

jest.mock('@/utils/api', () => ({
  buildApiHeaders: jest.fn((_wallet: string, requestId?: string) => ({ 'Content-Type': 'application/json', 'X-Request-Id': requestId })),
  buildAuthMessage: jest.fn((action: string) => `auth:${action}`),
  buildWalletAuthHeaders: jest.fn(() => ({ 'x-auth-message': 'auth:prompt', 'x-auth-sig': 'sig' })),
  generateId: jest.fn(() => 'generated-id'),
  generateUuid: jest.fn(() => 'request-1'),
}));

jest.mock('@/providers/AccountProvider', () => ({ useAccount: () => mockAccount }));

const USER = 'a'.repeat(64);
const ENV = ['EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE', 'EXPO_PUBLIC_PRYV_SEALED_SIGNERS'] as const;
const saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
const unknownOutcome = (hadData: boolean) => Object.assign(new Error('interrupted'), { name: 'SealedOutcomeUnknownError', hadData });
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

// The one-time result key every verified-only prompt in these tests requests, and the enclave's
// encryptedResult under it: bound to the request and job ids.
const RESULT = createPromptResultEncryption();
const sealResult = (
  content: string,
  { id = 'assistant-1', jobId = 'job-1', key = RESULT.key }: { id?: string; jobId?: string; key?: string } = {}
) =>
  encryptPromptOutboxEnvelope(
    { assistantMessage: { id, content, createdAt: 1 }, piiParameters: {} },
    key,
    `${PROMPT_RESULT_AAD_PREFIX}|requestId=request-1|jobId=${jobId}`
  );
const sealedPayload = (prompt: ReturnType<UseChatReturn['buildPromptRequest']>) => ({
  ...prompt.promptPayload,
  previewDigest: 'a'.repeat(64),
  previewReceipt: `v1.preview.1.${'a'.repeat(64)}`,
  resultEncryption: RESULT,
});

async function render(onFinish?: (message: ChatMessage, info: { baseMessages?: ChatMessage[] }) => void) {
  let latest: UseChatReturn | null = null;
  function Harness() {
    latest = useChat({ userId: USER, walletAddress: '0xabc', signMessage: async () => 'sig', onFinish });
    return null;
  }
  await act(async () => {
    renderer.create(<Harness />);
  });
  return () => latest!;
}

async function send(chat: () => UseChatReturn, text: string) {
  const prompt = chat().buildPromptRequest(text);
  let result: Promise<unknown>;
  await act(async () => {
    result = chat()
      .sendPromptRequest({
        promptPayload: sealedPayload(prompt),
        userMessage: prompt.userMessage,
        requestId: 'request-1',
      })
      .catch((error) => error);
    jest.advanceTimersByTime(100);
    await flush();
  });
  await act(async () => {
    await result!;
  });
  return { prompt, result: result! };
}

const statusResponse = (fields: Record<string, unknown>) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify({
    status: 'completed', userId: USER, chatId: 'generated-id', requestId: 'request-1', jobId: 'job-1',
    assistantMessageId: 'assistant-1', updatedAt: 1, ...fields,
  }),
});
const completedSnapshot = (output: string) => statusResponse({ encryptedResult: sealResult(output) });
// What whoever holds storage can put in a job record: a plaintext answer, flagged as not encrypted.
const FORGED = 'Forged answer';
const forgedRecord = (fields: Record<string, unknown> = {}) =>
  statusResponse({
    encryptedChatV2: false,
    assistantMessage: { id: 'assistant-1', role: 'assistant', content: FORGED },
    output: { bytes: FORGED.length, preview: FORGED },
    persistence: { jobRecord: 'stored', chatMessage: 'stored' },
    ...fields,
  });

describe('useChat in verified-only builds', () => {
  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockAccount.user = { encryptedChatV2Enabled: true };
    originalFetch = global.fetch;
    global.fetch = jest.fn() as typeof global.fetch;
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = 'true';
    process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS = '{"configured":true}';
  });

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    for (const name of ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it('streams an encrypted, noSave prompt only through the sealed channel', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { w: ['Sealed hello'] };
        yield { complete: true, assistantMessageId: 'assistant-1', encryptedResult: sealResult('Sealed hello') };
      })()
    );
    const chat = await render();
    await send(chat, 'Sealed prompt');
    expect(mockStreamNdjson).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    const [request] = mockStreamSealed.mock.calls[0];
    expect(request).toMatchObject({ method: 'POST', path: '/prompt' });
    expect(JSON.parse(request.body)).toMatchObject({
      userId: USER, privacyMode: 'confidential_compute', encryptedChatV2: true, noSave: true, resultEncryption: { key: RESULT.key },
    });
    expect(chat().messages[1]).toMatchObject({ role: 'assistant', content: 'Sealed hello' });
  });

  it('sends the value of an earlier label only where the question repeats it', async () => {
    mockStreamSealed.mockImplementation(() => (async function* () { yield { error: 'enough' }; })());
    const chat = await render();
    await act(async () => {
      chat().loadChat('generated-id', [{ id: 'u', role: 'user', createdAt: 1, content: '<PERSON_1> has a dog, <PERSON_2>',
        metadata: { piiParameters: { '<PERSON_1>': 'Peter Brown', '<PERSON_2>': 'Rex' } } }]);
    });
    await send(chat, 'Is Rex a good boy?');
    expect(JSON.parse(mockStreamSealed.mock.calls[0][0].body)).toMatchObject({
      message: { content: 'Is Rex a good boy?' }, chatPiiParameters: { '<PERSON_1>': '<PERSON_1>', '<PERSON_2>': 'Rex' },
    });
    expect(mockStreamSealed.mock.calls[0][0].body).not.toContain('Peter');
  });

  it('refuses to prompt until encrypted chat V2 is active for the account', async () => {
    mockAccount.user = { encryptedChatV2Enabled: false, hasLegacyChats: false };
    const chat = await render();
    const { result } = await send(chat, 'Too early');
    await expect(result).resolves.toMatchObject({ message: expect.stringMatching(/being enabled/) });
    expect(mockStreamSealed).not.toHaveBeenCalled();
  });

  it('asks to migrate legacy chats in a standard build first, unless /user reports none', async () => {
    for (const user of [{ encryptedChatV2Enabled: false }, { encryptedChatV2Enabled: false, hasLegacyChats: true }]) {
      mockAccount.user = user;
      const chat = await render();
      const { result } = await send(chat, 'Too early');
      await expect(result).resolves.toMatchObject({ message: expect.stringMatching(/standard build/) });
    }
    expect(mockStreamSealed).not.toHaveBeenCalled();
  });

  it('checks the request status after an authenticated SEALED_REPLAY instead of resending', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        throw Object.assign(new Error('replayed'), { name: 'SealedReplayError' });
      })()
    );
    mockSealedFetch.mockResolvedValue(completedSnapshot('Finished earlier'));
    const chat = await render();
    await send(chat, 'Prompt');
    expect(mockStreamSealed).toHaveBeenCalledTimes(1);
    expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', path: '/prompt/requests/request-1', query: { userId: USER } }));
    expect(chat().messages[1]).toMatchObject({ role: 'assistant', content: 'Finished earlier' });
  });

  it('after a broken sealed reply, checks the status and shows the full answer when it exists', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { w: ['The first half'] };
        throw unknownOutcome(true);
      })()
    );
    mockSealedFetch.mockResolvedValue(completedSnapshot('The first half and the second half'));
    const chat = await render();
    await send(chat, 'Prompt');
    expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({ path: '/prompt/jobs/job-1' }));
    const assistant = chat().messages.filter((message) => message.role === 'assistant');
    expect(assistant).toHaveLength(1);
    expect(assistant[0]).toMatchObject({ content: 'The first half and the second half' });
    expect(assistant[0].metadata?.incomplete).toBeUndefined();
  });

  it('reports at once when an authenticated request status says the prompt never arrived', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        throw unknownOutcome(false);
      })()
    );
    // Sealed under the prompt's own key_id: the transport says so.
    mockSealedFetch.mockResolvedValue({ ok: false, status: 404, text: async () => '{"error":"not found"}', sameKeyAsPrompt: true });
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({ name: 'PromptFailureError', code: 'PROMPT_NEVER_RECEIVED' });
    // One status read, no polling.
    expect(mockSealedFetch).toHaveBeenCalledTimes(1);
    expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({ path: '/prompt/requests/request-1' }));
    expect(chat().status).toBe('error');
  });

  it('sends x-request-id with every sealed prompt', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { complete: true, jobId: 'job-1', encryptedResult: sealResult('Hi') };
      })()
    );
    const chat = await render();
    await send(chat, 'Prompt');
    expect(mockStreamSealed.mock.calls[0][0].headers['X-Request-Id']).toBe('request-1');
    // Without one from the caller, the hook makes one.
    const prompt = chat().buildPromptRequest('Again');
    await act(async () => {
      const pending = chat()
        .sendPromptRequest({
          promptPayload: sealedPayload(prompt),
          userMessage: prompt.userMessage,
        })
        .catch((error) => error);
      jest.advanceTimersByTime(100);
      await flush();
      await pending;
    });
    expect(mockStreamSealed.mock.calls[1][0].headers['X-Request-Id']).toEqual(expect.stringMatching(/\S/));
  });

  it('fails at once on a sealed 409 REQUEST_ABANDONED, without a status read', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        throw Object.assign(new Error('Abandoned'), { name: 'NdjsonHttpError', status: 409, code: 'REQUEST_ABANDONED' });
      })()
    );
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({
      name: 'PromptFailureError',
      code: 'REQUEST_ABANDONED',
      userMessage: 'This prompt was not sent. Send it again.',
    });
    expect(mockSealedFetch).not.toHaveBeenCalled();
    expect(chat().status).toBe('error');
  });

  it('says that a server could not be verified, and sends the prompt no other way', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        throw notVerified('nonce');
      })()
    );
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({
      name: 'PromptFailureError',
      userMessage: 'The inference service could not be verified (nonce). Nothing was sent to it.',
    });
    expect(mockStreamSealed).toHaveBeenCalledTimes(1);
    for (const other of [mockSealedFetch, mockStreamNdjson, global.fetch]) expect(other).not.toHaveBeenCalled();
    expect(chat().status).toBe('error');
  });

  it('never takes a stale earlier answer from the status as this prompt\'s result', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { w: ['Partial'] };
        throw unknownOutcome(true);
      })()
    );
    mockSealedFetch.mockResolvedValue(
      statusResponse({ assistantMessageId: 'assistant-old', encryptedResult: sealResult('An earlier answer', { id: 'assistant-old' }) })
    );
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({ message: expect.stringMatching(/does not match/) });
    expect(chat().messages.some((message) => message.content === 'An earlier answer')).toBe(false);
    expect(chat().messages[1]).toMatchObject({ content: 'Partial', metadata: { incomplete: true, localOnly: true } });
  });

  it('fails a completed status whose answer cannot be read back, instead of completing from streamed text', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { w: ['Partial'] };
        throw unknownOutcome(true);
      })()
    );
    mockSealedFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        status: 'completed', userId: USER, chatId: 'generated-id', requestId: 'request-1', jobId: 'job-1',
        assistantMessageId: 'assistant-1', updatedAt: 1,
      }),
    });
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({ name: 'PromptFailureError', userMessage: expect.stringMatching(/could not be read back/) });
    const assistant = chat().messages.filter((message) => message.role === 'assistant');
    expect(assistant).toHaveLength(1);
    expect(assistant[0]).toMatchObject({ content: 'Partial', metadata: { incomplete: true, localOnly: true } });
  });

  it('keeps looking while the request status says received, then shows the answer', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        throw unknownOutcome(false);
      })()
    );
    mockSealedFetch
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ requestId: 'request-1', jobId: null, status: 'received' }) })
      .mockResolvedValueOnce(completedSnapshot('Answer after received'));
    const chat = await render();
    const prompt = chat().buildPromptRequest('Prompt');
    let result: Promise<unknown>;
    await act(async () => {
      result = chat()
        .sendPromptRequest({
          promptPayload: sealedPayload(prompt),
          userMessage: prompt.userMessage,
          requestId: 'request-1',
        })
        .catch((error) => error);
      jest.advanceTimersByTime(100);
      await flush();
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        jest.advanceTimersByTime(300);
        await flush();
      });
    }
    await act(async () => {
      await result!;
    });
    expect(mockSealedFetch).toHaveBeenCalledTimes(2);
    expect(mockSealedFetch.mock.calls[0][0]).toMatchObject({ path: '/prompt/requests/request-1' });
    expect(chat().messages[1]).toMatchObject({ role: 'assistant', content: 'Answer after received' });
  });

  // Starts a prompt, then lets the status lookup run through its polling delays.
  async function sendAndPoll(chat: () => UseChatReturn, text: string) {
    const prompt = chat().buildPromptRequest(text);
    let result: Promise<unknown>;
    await act(async () => {
      result = chat()
        .sendPromptRequest({
          promptPayload: sealedPayload(prompt),
          userMessage: prompt.userMessage,
          requestId: 'request-1',
        })
        .catch((error) => error);
      jest.advanceTimersByTime(100);
      await flush();
    });
    for (let i = 0; i < 12; i++) {
      await act(async () => {
        jest.advanceTimersByTime(2600);
        await flush();
      });
    }
    await act(async () => {
      await result!;
    });
    return result!;
  }

  it('does not take a sealed 404 under another key_id as proof that the prompt never arrived', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        throw unknownOutcome(false);
      })()
    );
    // Another enclave instance (a new key) has its own ledger: its 404 proves nothing.
    mockSealedFetch.mockResolvedValue({ ok: false, status: 404, text: async () => '{"error":"not found"}', sameKeyAsPrompt: false });
    const chat = await render();
    await expect(sendAndPoll(chat, 'Prompt')).resolves.toMatchObject({ mode: 'pending_recovery' });
    expect(mockSealedFetch.mock.calls.length).toBeGreaterThan(1);
  });

  it('checks the status when a reply ends without its completion event, and keeps the text incomplete without a result', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { w: ['The first half'] };
        // The final frame arrives, but the completion line never does.
      })()
    );
    mockSealedFetch.mockRejectedValue(Object.assign(new Error('lookup failed'), { name: 'SealedOutcomeUnknownError' }));
    const finished: ChatMessage[] = [];
    const chat = await render((message) => finished.push(message));
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({ mode: 'pending_recovery' });
    expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({ path: '/prompt/jobs/job-1' }));
    expect(finished).toHaveLength(0);
    expect(chat().messages[1]).toMatchObject({ content: 'The first half', metadata: { incomplete: true, localOnly: true } });
  });

  it('takes an authenticated async acceptance as the end of the reply, even for a streamed request', async () => {
    // The enclave's duplicate acceptance for a request id it already received: the earlier job.
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { accepted: true, status: 'accepted', requestId: 'request-1', jobId: 'job-earlier', assistantMessageId: 'assistant-earlier', duplicate: true };
      })()
    );
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({ mode: 'async', requestId: 'request-1', jobId: 'job-earlier' });
    expect(mockSealedFetch).not.toHaveBeenCalled();
  });

  it('shows the full answer from the status when a reply ends without its completion event', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { w: ['The first half'] };
      })()
    );
    mockSealedFetch.mockResolvedValue(completedSnapshot('The first half and the second half'));
    const chat = await render();
    await send(chat, 'Prompt');
    const assistant = chat().messages.filter((message) => message.role === 'assistant');
    expect(assistant).toHaveLength(1);
    expect(assistant[0]).toMatchObject({ content: 'The first half and the second half' });
    expect(assistant[0].metadata?.incomplete).toBeUndefined();
  });

  it('keeps an unknown outcome when the status read itself fails in plaintext', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        throw unknownOutcome(false);
      })()
    );
    // What the sealed channel throws for a plaintext 404 or 5xx: unauthenticated, outcome unknown.
    mockSealedFetch.mockRejectedValue(Object.assign(new Error('Sealed request failed (HTTP 404).'), { name: 'SealedOutcomeUnknownError', status: 404 }));
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({ mode: 'pending_recovery' });
  });

  it('keeps text shown before a broken sealed reply as an incomplete local message when no result is found', async () => {
    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { w: ['Partial'] };
        throw unknownOutcome(true);
      })()
    );
    mockSealedFetch.mockRejectedValue(new Error('lookup failed'));
    const chat = await render();
    const { result } = await send(chat, 'Prompt');
    await expect(result).resolves.toMatchObject({ mode: 'pending_recovery' });
    expect(chat().messages[1]).toMatchObject({ role: 'assistant', content: 'Partial', metadata: { incomplete: true, localOnly: true } });
  });

  it('never hands an incomplete message to persistence or sends it back as context', async () => {
    mockStreamSealed.mockImplementationOnce(() =>
      (async function* () {
        yield { w: ['Half an answer'] };
        throw unknownOutcome(true);
      })()
    );
    mockSealedFetch.mockRejectedValue(new Error('lookup failed'));
    const finished: { message: ChatMessage; baseMessages?: ChatMessage[] }[] = [];
    const chat = await render((message, info) => finished.push({ message, baseMessages: info.baseMessages }));
    await send(chat, 'Question A');
    expect(chat().messages.some((message) => message.metadata?.incomplete)).toBe(true);

    mockStreamSealed.mockImplementationOnce(() =>
      (async function* () {
        yield { w: ['Answer B'] };
        yield { complete: true, jobId: 'job-b', encryptedResult: sealResult('Answer B', { id: 'assistant-b', jobId: 'job-b' }) };
      })()
    );
    const { prompt } = await send(chat, 'Question B');
    expect(prompt.promptPayload.context).not.toContain('Half an answer');
    expect(finished).toHaveLength(1);
    expect(finished[0].baseMessages?.some((message) => message.metadata?.incomplete || message.metadata?.localOnly)).toBe(false);
    expect(finished[0].baseMessages?.some((message) => message.content === 'Half an answer')).toBe(false);
  });

  it('on Stop, aborts the stream, sends the cancel, and never stores the partial answer', async () => {
    let push: (value: Record<string, unknown>) => void = () => {};
    let aborted = false;
    mockStreamSealed.mockImplementation((request: { signal?: AbortSignal }) =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        while (true) {
          yield await new Promise<Record<string, unknown>>((resolve, reject) => {
            push = resolve;
            request.signal?.addEventListener('abort', () => {
              aborted = true;
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            });
          });
        }
      })()
    );
    mockSealedFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '{}' });
    const onFinish = jest.fn();
    const chat = await render(onFinish);
    const prompt = chat().buildPromptRequest('Question');
    await act(async () => {
      void chat().sendPromptRequest({
        promptPayload: sealedPayload(prompt),
        userMessage: prompt.userMessage,
      }).catch(() => {});
      jest.advanceTimersByTime(100);
      await flush();
    });
    await act(async () => {
      push({ w: ['Hello'] });
      await flush();
    });
    await act(async () => {
      await chat().stop();
    });
    expect(aborted).toBe(true);
    expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({ path: '/prompt/cancel' }));
    await act(async () => {
      push({ w: [' late'] });
      await flush();
    });
    // Shown as stopped, and neither saved nor sent as context for the next question.
    expect(onFinish).not.toHaveBeenCalled();
    expect(chat().status).toBe('ready');
    expect(chat().messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Hello', metadata: { stoppedEarly: true, incomplete: true, localOnly: true } });
    expect(JSON.stringify(chat().buildPromptRequest('Next').promptPayload)).not.toContain('Hello');
  });

  it.each([true, false])('never stores an answer the enclave reports as canceled, with its result: %s', async (withResult) => {
    mockStreamSealed.mockImplementation(() => (async function* () {
      yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
      yield { w: ['Hello'] };
      yield { canceled: true, ...(withResult ? { encryptedResult: sealResult('Hello') } : {}) };
    })());
    const onFinish = jest.fn();
    const chat = await render(onFinish);
    await send(chat, 'Question');
    expect(onFinish).not.toHaveBeenCalled();
    expect(chat().messages.at(-1)).toMatchObject({ content: 'Hello', metadata: { stoppedEarly: true, localOnly: true } });
  });

  it('stops locally first and sends the cancel in the background', async () => {
    let push: (value: Record<string, unknown>) => void = () => {};
    mockStreamSealed.mockImplementation((request: { signal?: AbortSignal }) =>
      (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        while (!request.signal?.aborted) {
          yield await new Promise<Record<string, unknown>>((resolve, reject) => {
            push = resolve;
            request.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
          });
        }
      })()
    );
    mockSealedFetch.mockImplementation(() => new Promise(() => {}));
    const chat = await render();
    const prompt = chat().buildPromptRequest('Question');
    await act(async () => {
      void chat().sendPromptRequest({
        promptPayload: sealedPayload(prompt),
        userMessage: prompt.userMessage,
      }).catch(() => {});
      jest.advanceTimersByTime(100);
      await flush();
    });
    await act(async () => {
      push({ w: ['Hello'] });
      await flush();
    });
    expect(chat().status).toBe('streaming');

    let stopped = false;
    await act(async () => {
      void Promise.resolve(chat().stop()).then(() => {
        stopped = true;
      });
      await flush();
    });
    expect(stopped).toBe(true);
    expect(chat().status).toBe('ready');
    expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({ path: '/prompt/cancel' }));
  });

  it('keeps a prompt\'s key_id and ts with its request, and after a restart trusts a sealed 404 only under that key', async () => {
    mockStreamSealed.mockImplementation((request: { onPromptSealed?: (entry: { keyId: string; ts: number }) => void }) =>
      (async function* () {
        request.onPromptSealed?.({ keyId: 'ab'.repeat(8), ts: 1766000000123 });
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { complete: true, encryptedResult: sealResult('Done') };
      })()
    );
    const sealedPrompts: unknown[] = [];
    let latest: UseChatReturn | null = null;
    function Harness() {
      latest = useChat({ userId: USER, walletAddress: '0xabc', signMessage: async () => 'sig', onPromptSealed: (meta) => void sealedPrompts.push(meta) });
      return null;
    }
    await act(async () => {
      renderer.create(<Harness />);
    });
    const chat = () => latest!;
    await send(chat, 'Prompt');
    expect(sealedPrompts).toEqual([{ requestId: 'request-1', keyId: 'ab'.repeat(8), ts: 1766000000123 }]);

    // After a restart, recovery reads the status with what the pending request kept.
    mockSealedFetch.mockResolvedValue({ ok: false, status: 404, text: async () => '{"error":"Not found"}', sameKeyAsPrompt: true });
    let result: unknown;
    await act(async () => {
      result = await chat().resumePendingRequest({
        requestId: 'request-1', chatId: 'generated-id', startedAt: 1766000000000, resultEncryptionKey: RESULT.key,
        promptKeyId: 'ab'.repeat(8), promptTs: 1766000000123,
      });
    });
    expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET', path: '/prompt/requests/request-1', notBefore: 1766000000123, promptKeyId: 'ab'.repeat(8),
    }));
    expect(result).toMatchObject({ kind: 'failed', failure: { code: 'PROMPT_NEVER_RECEIVED' } });
    expect(mockSealedFetch).toHaveBeenCalledTimes(1);
  });

  // Whoever holds storage can forge a job record: encryptedChatV2 false and an invented plaintext
  // answer. Verified-only builds take an answer only from the encrypted result under the request's
  // own one-time key, so a forged record ends as failed or unknown, its text never shown or saved.
  describe('a forged job record', () => {
    it('is no answer in the request status', async () => {
      mockStreamSealed.mockImplementation(() =>
        (async function* () {
          yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
          yield { w: ['Partial'] };
          throw unknownOutcome(true);
        })()
      );
      mockSealedFetch.mockResolvedValue(forgedRecord());
      const finished: ChatMessage[] = [];
      const chat = await render((message) => finished.push(message));
      const { result } = await send(chat, 'Prompt');
      await expect(result).resolves.toMatchObject({ name: 'PromptFailureError', userMessage: expect.stringMatching(/could not be read back/) });
      expect(mockSealedFetch).toHaveBeenCalledWith(expect.objectContaining({ path: '/prompt/jobs/job-1' }));
      expect(chat().messages.some((message) => message.content.includes(FORGED))).toBe(false);
      expect(chat().messages[1]).toMatchObject({ content: 'Partial', metadata: { incomplete: true, localOnly: true } });
      expect(finished).toHaveLength(0);
    });

    it('is no answer in a completion event, and neither is a result under another key or job', async () => {
      for (const completion of [
        { complete: true, encryptedChatV2: false, assistantMessage: { id: 'assistant-1', content: FORGED } },
        { complete: true, encryptedResult: sealResult(FORGED, { key: createPromptResultEncryption().key }) },
        { complete: true, encryptedResult: sealResult(FORGED, { jobId: 'job-other' }) },
      ]) {
        mockStreamSealed.mockImplementation(() =>
          (async function* () {
            yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
            yield { w: ['Streamed'] };
            yield completion;
          })()
        );
        // The status read the outcome falls back to holds the same forged record.
        mockSealedFetch.mockResolvedValue(forgedRecord());
        const finished: ChatMessage[] = [];
        const chat = await render((message) => finished.push(message));
        const { result } = await send(chat, 'Prompt');
        await expect(result).resolves.toMatchObject({ name: 'PromptFailureError', userMessage: expect.stringMatching(/could not be read back/) });
        expect(chat().messages.some((message) => message.content.includes(FORGED))).toBe(false);
        expect(chat().messages[1]).toMatchObject({ content: 'Streamed', metadata: { incomplete: true, localOnly: true } });
        expect(finished).toHaveLength(0);
      }
    });

    it('never overrides the encrypted result of the same completion', async () => {
      mockStreamSealed.mockImplementation(() =>
        (async function* () {
          yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
          yield { w: ['Real answer'] };
          yield { complete: true, assistantMessage: { id: 'assistant-1', content: FORGED }, encryptedResult: sealResult('Real answer') };
        })()
      );
      const chat = await render();
      await send(chat, 'Prompt');
      expect(chat().messages[1]).toMatchObject({ role: 'assistant', content: 'Real answer' });
      expect(mockSealedFetch).not.toHaveBeenCalled();
    });

    async function resume(chat: () => UseChatReturn, withKey = true) {
      let result: unknown;
      await act(async () => {
        result = await chat().resumePendingRequest({
          requestId: 'request-1', chatId: 'generated-id', jobId: 'job-1', assistantMessageId: 'assistant-1',
          resultEncryptionKey: withKey ? RESULT.key : undefined,
        });
      });
      return result;
    }

    it('is no answer in a job-stream replay, completed or canceled, with or without the request\'s key', async () => {
      const terminals = [
        { complete: true, encryptedChatV2: false, assistantMessage: { id: 'assistant-1', content: FORGED } },
        { canceled: true, assistantMessage: { id: 'assistant-1', content: FORGED } },
      ];
      for (const [terminal, withKey] of terminals.flatMap((entry) => [[entry, true], [entry, false]] as const)) {
        mockSealedFetch.mockResolvedValue(statusResponse({ status: 'running' }));
        mockStreamSealed.mockImplementation(() =>
          (async function* () {
            yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
            yield { w: ['Replayed'] };
            yield terminal;
          })()
        );
        const finished: ChatMessage[] = [];
        const chat = await render((message) => finished.push(message));
        const result = await resume(chat, withKey);
        expect(result).toMatchObject({ kind: 'complete' in terminal ? 'needs_reconcile' : 'resumed_stream' });
        expect(mockStreamSealed).toHaveBeenLastCalledWith(expect.objectContaining({ path: '/prompt/jobs/job-1/stream' }), expect.anything());
        expect(chat().messages.some((message) => message.content.includes(FORGED))).toBe(false);
        expect(chat().messages).toEqual([expect.objectContaining({ content: 'Replayed', metadata: expect.objectContaining({ incomplete: true, localOnly: true }) })]);
        expect(finished).toHaveLength(0);
      }
    });

    it('is no stored answer when a resumed job is stopped, here or elsewhere', async () => {
      // Stopped here, while its stream is read again.
      mockSealedFetch.mockResolvedValue(statusResponse({ status: 'running' }));
      mockStreamSealed.mockImplementation((request: { signal?: AbortSignal }) => (async function* () {
        yield { jobId: 'job-1', assistantMessageId: 'assistant-1' };
        yield { w: ['Replayed'] };
        yield await new Promise<Record<string, unknown>>((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      })());
      const onFinish = jest.fn();
      const chat = await render(onFinish);
      await act(async () => {
        void chat().resumePendingRequest({
          requestId: 'request-1', chatId: 'generated-id', jobId: 'job-1', assistantMessageId: 'assistant-1', resultEncryptionKey: RESULT.key,
        }).catch(() => {});
        for (let i = 0; i < 20; i += 1) {
          jest.advanceTimersByTime(100);
          await flush();
        }
      });
      await act(async () => {
        await chat().stop();
      });
      expect(onFinish).not.toHaveBeenCalled();
      expect(chat().messages).toEqual([expect.objectContaining({ content: 'Replayed', metadata: expect.objectContaining({ stoppedEarly: true, localOnly: true }) })]);

      // Stopped elsewhere: the status says canceled and carries the text up to there.
      mockSealedFetch.mockResolvedValue(statusResponse({ status: 'canceled', encryptedResult: sealResult('Half an answer') }));
      const other = await render(onFinish);
      await expect(resume(other)).resolves.toMatchObject({ kind: 'failed', failure: { userMessage: expect.stringMatching(/stopped before it finished/) } });
      expect(onFinish).not.toHaveBeenCalled();
    });

    it('is no answer when a resumed status says completed or canceled, nor without the request\'s key', async () => {
      const cases: [ReturnType<typeof statusResponse>, boolean, RegExp][] = [
        [forgedRecord(), true, /could not be read back/],
        [forgedRecord({ status: 'canceled' }), true, /stopped before it finished/],
        // A genuine result proves nothing to a resume that lost the request's key.
        [completedSnapshot('Genuine answer'), false, /could not be read back/],
      ];
      for (const [status, withKey, message] of cases) {
        mockSealedFetch.mockResolvedValue(status);
        const finished: ChatMessage[] = [];
        const chat = await render((entry) => finished.push(entry));
        const result = await resume(chat, withKey);
        expect(result).toMatchObject({ kind: 'failed', failure: { userMessage: expect.stringMatching(message) } });
        expect(chat().messages).toEqual([]);
        expect(finished).toHaveLength(0);
      }
      // With the key, the genuine result is the answer.
      mockSealedFetch.mockResolvedValue(completedSnapshot('Genuine answer'));
      const chat = await render();
      await expect(resume(chat)).resolves.toMatchObject({ kind: 'completed' });
      expect(chat().messages).toEqual([expect.objectContaining({ role: 'assistant', content: 'Genuine answer' })]);
    });
  });

  it('refuses a prompt, async or streamed, that requests no encrypted result, and sends the key with one that does', async () => {
    const chat = await render();
    for (const preferAsync of [false, true]) {
      const prompt = chat().buildPromptRequest('Prompt');
      const { resultEncryption: _requested, ...withoutResult } = sealedPayload(prompt);
      let error: unknown;
      await act(async () => {
        error = await chat()
          .sendPromptRequest({ promptPayload: withoutResult, userMessage: prompt.userMessage, requestId: 'request-1', preferAsync })
          .catch((caught) => caught);
      });
      expect(error).toMatchObject({ message: expect.stringMatching(/must request an encrypted result/) });
    }
    expect(mockStreamSealed).not.toHaveBeenCalled();

    mockStreamSealed.mockImplementation(() =>
      (async function* () {
        yield { accepted: true, status: 'accepted', requestId: 'request-1', jobId: 'job-1', assistantMessageId: 'assistant-1' };
      })()
    );
    const prompt = chat().buildPromptRequest('Prompt');
    await act(async () => {
      const pending = chat()
        .sendPromptRequest({ promptPayload: sealedPayload(prompt), userMessage: prompt.userMessage, requestId: 'request-1', preferAsync: true })
        .catch((caught) => caught);
      jest.advanceTimersByTime(100);
      await flush();
      await expect(pending).resolves.toMatchObject({ mode: 'async', jobId: 'job-1' });
    });
    const [request] = mockStreamSealed.mock.calls[0];
    expect(request.headers.Prefer).toBe('respond-async');
    expect(JSON.parse(request.body).resultEncryption).toEqual(RESULT);
  });
});
