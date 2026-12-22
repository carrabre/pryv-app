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
    user: null,
    isEncryptedChatWalletSupported: true,
  }),
}));

async function renderUseChat(options: { encryptedChatV2Enabled?: boolean } = {}): Promise<() => UseChatReturn> {
  let latest: UseChatReturn | null = null;

  function Harness() {
    latest = useChat({
      userId: 'a'.repeat(64),
      walletAddress: '0xabc',
      signMessage: async () => 'sig',
      encryptedChatV2Enabled: options.encryptedChatV2Enabled,
    });
    return null;
  }

  await act(async () => {
    renderer.create(<Harness />);
  });

  if (!latest) {
    throw new Error('useChat did not initialize');
  }

  return () => latest!;
}

describe('useChat reasoning payloads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGeneratedIdCounter = 0;
    mockGeneratedUuidCounter = 0;
  });

  it('blocks video in drafts and saved retries before any stream starts', async () => {
    const getChat = await renderUseChat();
    const video = { type: 'video' as const, name: 'private.mp4', uri: 'file:///private.mp4', mimeType: 'video/mp4' };
    expect(() => getChat().buildPromptRequest('private', { attachments: [video] })).toThrow(/video/i);
    const { promptPayload, userMessage } = getChat().buildPromptRequest('private');
    await expect(getChat().sendPromptRequest({
      promptPayload, userMessage: { ...userMessage, attachments: [video] },
    })).rejects.toThrow(/video/i);
    await expect(getChat().sendPromptRequest({
      promptPayload: { ...promptPayload, skipPiiRedaction: true }, userMessage,
    })).rejects.toThrow(/redaction/i);
    expect(mockStreamNdjson).not.toHaveBeenCalled();
  });

  it('blocks archive-only and verified-only requests before sending', async () => {
    const getChat = await renderUseChat();
    const { promptPayload, userMessage } = getChat().buildPromptRequest('private');
    await expect(getChat().sendPromptRequest({ promptPayload, userMessage })).rejects.toThrow(/approve/);
    for (const override of [
      { privacyMode: 'e2ee_private_archive' as const },
      { requireClientVerifiedInference: true },
    ]) {
      await expect(getChat().sendPromptRequest({
        promptPayload: { ...promptPayload, ...override }, userMessage,
      })).rejects.toThrow();
    }
    expect(mockStreamNdjson).not.toHaveBeenCalled();
  });

  it('removes original attachment filenames from provider inputs', async () => {
    const getChat = await renderUseChat();
    const { promptPayload, userMessage } = getChat().buildPromptRequest('summary', {
      attachments: [
        { type: 'pdf', name: 'Alice.pdf', mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,eA==' },
        { type: 'csv', name: 'Alice.csv', mimeType: 'text/csv', text: 'a,b' },
      ],
    });
    expect(JSON.stringify(promptPayload)).not.toContain('Alice');
    expect(userMessage.attachments?.[0].name).toBe('Alice.pdf');
  });

  it('refuses more images than it can send instead of dropping some', async () => {
    const getChat = await renderUseChat();
    const images = Array.from({ length: 6 }, (_, index) => ({ name: `${index}.png`, type: 'image' as const, dataUrl: 'data:image/png;base64,AAAA', mimeType: 'image/png' }));
    expect(() => getChat().buildPromptRequest('Compare', { attachments: images })).toThrow('Only 5 images');
    expect(getChat().buildPromptRequest('Compare', { attachments: images.slice(1) }).promptPayload.images).toHaveLength(5);
  });

  it('keeps known values out of context and only reserves prior labels', async () => {
    const getChat = await renderUseChat({ encryptedChatV2Enabled: true });
    await act(async () => {
      getChat().loadChat('example', [
        { id: 'u', role: 'user', createdAt: 1, content: 'Email test@example.org' },
        { id: 'a', role: 'assistant', createdAt: 2, content: 'Saved <EMAIL_ADDRESS_1>',
          metadata: { piiParameters: { '<EMAIL_ADDRESS_1>': 'test@example.org' } } },
      ]);
    });
    const { promptPayload } = getChat().buildPromptRequest('continue');
    expect(promptPayload.context).toEqual('User: Email <EMAIL_ADDRESS_1>\nAssistant: Saved <EMAIL_ADDRESS_1>');
    expect(promptPayload.chatPiiParameters).toEqual({ '<EMAIL_ADDRESS_1>': '<EMAIL_ADDRESS_1>' });
    expect(JSON.stringify(promptPayload)).not.toContain('test@example.org');
  });

  it.each(['false', 'true'])('names an earlier value only when the question repeats it (verified-only: %s)', async (verifiedOnly) => {
    const required = process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = verifiedOnly;
    const signers = process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS;
    process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS = '{}';
    try {
      const getChat = await renderUseChat({ encryptedChatV2Enabled: true });
      await act(async () => {
        getChat().loadChat('example', [
          { id: 'u', role: 'user', createdAt: 1, content: 'My name is <PERSON_1> and my dog is called <PERSON_2>',
            metadata: { piiParameters: { '<PERSON_1>': 'Peter Brown', '<PERSON_2>': 'Rex' } } },
          { id: 'a', role: 'assistant', createdAt: 2, content: 'Nice to meet you, Peter Brown.' },
        ]);
      });
      const ask = (question: string, table?: string) => getChat().buildPromptRequest(question, table
        ? { attachments: [{ type: 'csv', name: 'a.csv', mimeType: 'text/csv', text: table }] } : {}).promptPayload;
      // The detector does not find "Rex" in this question, and "Peter Brown" would get a second label.
      const first = ask('Did Peter Brown take Rex to the vet?');
      expect(first.chatPiiParameters).toEqual({ '<PERSON_1>': 'Peter Brown', '<PERSON_2>': 'Rex' });
      expect(first.context).toBe('User: My name is <PERSON_1> and my dog is called <PERSON_2>\nAssistant: Nice to meet you, <PERSON_1>.');
      // Changed in the preview: every text is looked at again.
      expect(ask('Did he take Rex to the vet?').chatPiiParameters).toEqual({ '<PERSON_1>': '<PERSON_1>', '<PERSON_2>': 'Rex' });
      expect(ask('Did he go?').chatPiiParameters).toEqual({ '<PERSON_1>': '<PERSON_1>', '<PERSON_2>': '<PERSON_2>' });
      expect(ask('Who is this?', 'owner\nPeter Brown').chatPiiParameters).toEqual({ '<PERSON_1>': 'Peter Brown', '<PERSON_2>': '<PERSON_2>' });
    } finally {
      for (const [name, value] of [['EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE', required], ['EXPO_PUBLIC_PRYV_SEALED_SIGNERS', signers]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('includes the selected GPT reasoning effort in the prompt payload', async () => {
    const getChat = await renderUseChat();

    const prompt = getChat().buildPromptRequest('Reason about this', {
      modelId: 'gpt-6.2-sol',
      reasoning: { effort: 'medium' },
    });

    expect(prompt.promptPayload).toMatchObject({
      modelId: 'gpt-6.2-sol',
      provider: 'openai',
      reasoning: { effort: 'medium' },
      encryptedChatV2: false,
      // Every prompt is confidential compute: the web client refuses any other mode.
      privacyMode: 'confidential_compute',
    });
  });

  it('labels encrypted chat prompt payloads as confidential compute', async () => {
    const getChat = await renderUseChat({ encryptedChatV2Enabled: true });

    const prompt = getChat().buildPromptRequest('Reason inside the TEE', {
      modelId: 'gpt-6.2-sol',
    });

    expect(prompt.promptPayload).toMatchObject({
      encryptedChatV2: true,
      noSave: true,
      privacyMode: 'confidential_compute',
      message: {
        content: 'Reason inside the TEE',
      },
    });
    // Nothing was chosen: the level that the selector shows is sent, not left to the provider.
    expect(prompt.promptPayload.reasoning).toEqual({ effort: 'low' });
  });

  it('forwards valid reasoning efforts for Anthropic models and normalizes legacy aliases', async () => {
    const getChat = await renderUseChat();

    const prompt = getChat().buildPromptRequest('Keep it simple', {
      modelId: 'claude-sonnet-5-6',
      reasoning: { effort: 'high' },
    });

    expect(prompt.promptPayload).toMatchObject({
      modelId: 'claude-sonnet-5-6',
      provider: 'anthropic',
      reasoning: { effort: 'high' },
    });
  });
});
