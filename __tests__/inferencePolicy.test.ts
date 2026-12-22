import { piiPreview, normalizePiiPreviewResponse } from '@/lib/pii/client';
import { forInference } from '@/lib/pii/history';
import { assertInferenceAllowed, assertPreviewBinding, resolvePiiLabels } from '@/lib/pii/inferencePolicy';
import type { PiiPreviewRequest } from '@/lib/pii/types';

jest.mock('@/constants/api', () => ({
  ...jest.requireActual('@/constants/api'),
  buildTeeEnclaveUrl: (path: string) => `https://tee.example${path}`,
}));

const draft: PiiPreviewRequest = {
  message: { id: 'm', role: 'user', createdAt: 1, content: 'synthetic' },
  modelId: 'gpt-6.2-sol', provider: 'openai', userId: 'account', chatId: 'chat',
  encryptedChatV2: true, noSave: true, privacyMode: 'confidential_compute',
  walletAddress: 'wallet', authMessage: 'example', signature: 'fixture',
};

const preview = normalizePiiPreviewResponse({
  preview: { model_id: draft.modelId, provider: draft.provider, clean_prompt: 'synthetic' },
  draft_digest: 'a'.repeat(64), stateless: true, encrypted_chat_v2: true,
  preview_digest_supported: true, preview_receipt: 'v1.preview.123.' + 'a'.repeat(64),
});

it('requires explicit stateless digest support and the reviewed destination', () => {
  expect(() => assertPreviewBinding(draft, preview)).not.toThrow();
  for (const override of [
    { previewDigestSupported: false },
    { previewReceipt: undefined },
    { stateless: false },
    { draftDigest: '' },
    { preview: { ...preview.preview, provider: 'other' } },
    { preview: { ...preview.preview, modelId: 'other' } },
  ]) expect(() => assertPreviewBinding(draft, { ...preview, ...override })).toThrow();
});

it('requires an unexpired approval draft on stateful requests', () => {
  const legacy = { ...draft, encryptedChatV2: false };
  const stateful = { ...preview, stateless: false, encryptedChatV2: false, draftId: 'draft' };
  expect(() => assertPreviewBinding(legacy, stateful)).toThrow();
  expect(() => assertPreviewBinding(legacy, { ...stateful, expiresAt: Date.now() + 60000 })).not.toThrow();
});

it('does not send raw previews for verified-only builds, archive mode or redaction bypass', async () => {
  const originalFetch = global.fetch;
  const required = process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
  global.fetch = jest.fn();
  try {
    await expect(piiPreview({ ...draft, privacyMode: 'e2ee_private_archive' })).rejects.toThrow(/archives/);
    await expect(piiPreview({ ...draft, skipPiiRedaction: { text: true } })).rejects.toThrow(/redaction/);
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = 'true';
    await expect(piiPreview(draft)).rejects.toThrow(/verify/);
    expect(global.fetch).not.toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
    if (required === undefined) delete process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    else process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = required;
  }
});

it('shows the reason that the enclave gives for refusing a preview', async () => {
  const originalFetch = global.fetch;
  const refuseWith = (status: number, body: string) => {
    global.fetch = jest.fn(async () => ({ ok: false, status, text: async () => body })) as unknown as typeof fetch;
  };
  const reason = 'This message has 4,001 characters. The limit is 4,000.';
  try {
    refuseWith(400, JSON.stringify({ error: reason, code: 'MESSAGE_TOO_LONG' }));
    await expect(piiPreview(draft)).rejects.toMatchObject({ code: 'MESSAGE_TOO_LONG', cause: reason });
    // The error page of a server in front of the enclave.
    refuseWith(413, '<html>Request Entity Too Large</html>');
    await expect(piiPreview(draft)).rejects.toMatchObject({ code: 'http_error', cause: 'PII request failed (HTTP 413).' });
  } finally {
    global.fetch = originalFetch;
  }
});

it('resolves reservations locally without replaying raw maps', () => {
  const prior = { '<PERSON_1>': 'Morgan Example' };
  const reply = { '<PERSON_1>': '<PERSON_1>', '<PERSON_2>': 'Alex Example' };
  expect(resolvePiiLabels(reply, prior)).toEqual({ ...prior, '<PERSON_2>': 'Alex Example' });
  expect(resolvePiiLabels(reply, {})).toEqual({ '<PERSON_2>': 'Alex Example' });
  expect(() => assertInferenceAllowed({ ...draft, chatPiiParameters: prior })).toThrow(/privacy map/);
});

describe.each(['false', 'true'])('values that were hidden earlier (verified-only: %s)', (verifiedOnly) => {
  const names = ['EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE', 'EXPO_PUBLIC_PRYV_SEALED_SIGNERS'] as const;
  const saved = names.map((name) => process.env[name]);
  beforeEach(() => {
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = verifiedOnly;
    process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS = '{}';
  });
  afterEach(() => names.forEach((name, index) => {
    if (saved[index] === undefined) delete process.env[name];
    else process.env[name] = saved[index];
  }));
  const request = (content: string, chatPiiParameters: Record<string, string>, table?: string) => ({
    ...draft,
    message: { ...draft.message, content },
    context: 'User: I am Peter Brown (<PERSON_3>), ann@example.org knows me',
    csvs: table ? [{ fileName: 'table-1.csv', text: table }] : undefined,
    chatPiiParameters,
  });
  const earlier = { '<PERSON_1>': 'Peter Brown', '<PERSON_2>': 'Ann', '<EMAIL_ADDRESS_1>': 'ann@example.org', '<PERSON_3>': 'Peter Brown' };
  const reserved = Object.fromEntries(Object.keys(earlier).map((label) => [label, label]));

  it('go with their label only when the request repeats them', () => {
    const wire = forInference(request('Annual report for Peter Brown', earlier));
    expect(wire.message.content).toBe('Annual report for Peter Brown');
    expect(wire.context).toBe('User: I am <PERSON_1> (<PERSON_1>), <EMAIL_ADDRESS_1> knows me');
    expect(wire.chatPiiParameters).toEqual({ ...reserved, '<PERSON_1>': 'Peter Brown' });
    const table = forInference(request('Summary', earlier, 'name\nAnn'));
    expect(table.chatPiiParameters).toEqual({ ...reserved, '<PERSON_2>': 'Ann' });
    for (const allowed of [wire, table, request('Summary', reserved)]) expect(() => assertInferenceAllowed(allowed)).not.toThrow();
  });

  it('are refused in any other request', () => {
    for (const refused of [
      request('Annual report for Peter Brown', earlier),
      request('Annual report', { '<PERSON_2>': 'Ann' }),
      request('Annual report for Peter Brown', { PERSON_1: 'Peter Brown' }),
      request('Summary', { '<PERSON_2>': '' }),
    ]) expect(() => assertInferenceAllowed(refused)).toThrow(/privacy map/);
  });
});

it('counts an earlier label as hidden only where it stands in the message', async () => {
  const originalFetch = global.fetch;
  // The names are turned off now, and the enclave returns the label it was given all the same.
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({
    ...preview, encrypted_chat_v2: true, preview_digest_supported: true,
    preview: { ...preview.preview, cleanPrompt: 'Rex saw <EMAIL_ADDRESS_1>' },
    piiParameters: { '<PERSON_1>': 'Rex', '<EMAIL_ADDRESS_1>': 'ann@example.org', '<EMAIL_ADDRESS_2>': '<EMAIL_ADDRESS_2>' },
  }) })) as unknown as typeof fetch;
  try {
    const { piiParameters } = await piiPreview({
      ...draft, message: { ...draft.message, content: 'Rex saw ann@example.org' },
      chatPiiParameters: { '<PERSON_1>': 'Rex', '<EMAIL_ADDRESS_1>': 'ann@example.org', '<EMAIL_ADDRESS_2>': '<EMAIL_ADDRESS_2>' },
    });
    expect(piiParameters).toEqual({ '<EMAIL_ADDRESS_1>': 'ann@example.org' });
  } finally {
    global.fetch = originalFetch;
  }
});
