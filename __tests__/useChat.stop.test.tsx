import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { useChat, type UseChatReturn } from '@/hooks/useChat';

const mockStreamNdjson = jest.fn();
let mockGeneratedIdCounter = 0;
let mockGeneratedUuidCounter = 0;

jest.mock('@/utils/ndjson', () => ({
  streamNdjson: (...args: unknown[]) => mockStreamNdjson(...args),
}));

jest.mock('@/utils/diagnostics', () => ({
  diagLog: jest.fn(),
}));

jest.mock('@/utils/haptics', () => ({
  hapticError: jest.fn(),
  hapticHeavy: jest.fn(),
  hapticLight: jest.fn(),
  hapticMedium: jest.fn(),
}));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn(() => 'https://tee.test/prompt'),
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

describe('useChat stop behavior', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockGeneratedIdCounter = 0;
    mockGeneratedUuidCounter = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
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
        promptPayload: prompt.promptPayload,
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
});
