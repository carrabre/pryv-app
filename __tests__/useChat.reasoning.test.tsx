import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { useChat, type UseChatReturn } from '@/hooks/useChat';

const mockStreamNdjson = jest.fn();
let mockGeneratedIdCounter = 0;
let mockGeneratedUuidCounter = 0;

jest.mock('@/utils/ndjson', () => ({
  streamNdjson: (...args: unknown[]) => mockStreamNdjson(...args),
  isRecoverableNdjsonTransportError: jest.fn(() => false),
}));

jest.mock('@/utils/haptics', () => ({
  hapticError: jest.fn(),
  hapticHeavy: jest.fn(),
  hapticLight: jest.fn(),
  hapticMedium: jest.fn(),
}));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn((path: string) => `https://tee.test${path}`),
  MAX_VIDEO_FILES: 1,
  MAX_VISION_IMAGES: 5,
}));

jest.mock('@/utils/api', () => ({
  attachWalletQueryAuth: jest.fn(),
  buildApiHeaders: jest.fn(() => ({ 'Content-Type': 'application/json' })),
  buildAuthMessage: jest.fn((action: string) => `auth:${action}`),
  buildWalletAuthHeaders: jest.fn(() => ({ 'x-auth-sig': 'sig' })),
  generateId: jest.fn(() => `generated-id-${++mockGeneratedIdCounter}`),
  generateUuid: jest.fn(() => `generated-uuid-${++mockGeneratedUuidCounter}`),
}));

jest.mock('@/providers/AccountProvider', () => ({
  useAccount: () => ({
    user: null,
    isEncryptedChatWalletSupported: true,
  }),
}));

async function renderUseChat(): Promise<UseChatReturn> {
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

  if (!latest) {
    throw new Error('useChat did not initialize');
  }

  return latest;
}

describe('useChat reasoning payloads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGeneratedIdCounter = 0;
    mockGeneratedUuidCounter = 0;
  });

  it('includes the selected GPT reasoning effort in the prompt payload', async () => {
    const chat = await renderUseChat();

    const prompt = chat.buildPromptRequest('Reason about this', {
      modelId: 'gpt-5.5',
      reasoning: { effort: 'medium' },
    });

    expect(prompt.promptPayload).toMatchObject({
      modelId: 'gpt-5.5',
      provider: 'openai',
      reasoning: { effort: 'medium' },
    });
  });

  it('drops reasoning from prompt payloads for non-GPT models', async () => {
    const chat = await renderUseChat();

    const prompt = chat.buildPromptRequest('Keep it simple', {
      modelId: 'claude-sonnet-4-6',
      reasoning: { effort: 'high' },
    });

    expect(prompt.promptPayload).toMatchObject({
      modelId: 'claude-sonnet-4-6',
      provider: 'anthropic',
    });
    expect(prompt.promptPayload.reasoning).toBeUndefined();
  });
});
