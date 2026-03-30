import { normalizePiiPreviewResponse } from '@/lib/pii/client';
import { getPiiPreviewText } from '@/utils/piiPreview';

describe('PII preview normalization', () => {
  it('normalizes snake_case preview payloads and prefers cleanPrompt', () => {
    const normalized = normalizePiiPreviewResponse({
      draft_id: 'draft-1',
      draft_digest: 'digest-1',
      expires_at: 12345,
      pii_parameters: {
        '<PHONE_NUMBER_1>': '415-555-0123',
      },
      preview: {
        provider: 'openai',
        model_id: 'gpt-5.4',
        clean_prompt: 'Call <PHONE_NUMBER_1> please.',
        content_for_model: [
          {
            type: 'input_text',
            text: 'Fallback text',
          },
        ],
        pii_parameters: {
          '<PERSON_1>': 'Ada Lovelace',
        },
      },
    });

    expect(normalized).toEqual({
      draftId: 'draft-1',
      draftDigest: 'digest-1',
      expiresAt: 12345,
      preview: {
        provider: 'openai',
        modelId: 'gpt-5.4',
        cleanPrompt: 'Call <PHONE_NUMBER_1> please.',
        contentForModel: [
          {
            type: 'input_text',
            text: 'Fallback text',
          },
        ],
        normalizedTools: null,
      },
      piiParameters: {
        '<PHONE_NUMBER_1>': '415-555-0123',
        '<PERSON_1>': 'Ada Lovelace',
      },
    });

    expect(
      getPiiPreviewText(normalized, {
        message: {
          id: 'msg-1',
          role: 'user',
          createdAt: 1,
          content: 'Original draft text',
        },
        modelId: 'gpt-5.4',
        provider: 'openai',
        userId: 'user-1',
        chatId: 'chat-1',
      })
    ).toBe('Call <PHONE_NUMBER_1> please.');
  });

  it('normalizes camelCase preview payloads and falls back to contentForModel text', () => {
    const normalized = normalizePiiPreviewResponse({
      draftId: 'draft-2',
      draftDigest: 'digest-2',
      expiresAt: 67890,
      preview: {
        provider: 'anthropic',
        modelId: 'claude-sonnet-4-6',
        cleanPrompt: '',
        contentForModel: [
          {
            type: 'input_text',
            text: 'Redacted fallback text',
          },
        ],
      },
      piiParameters: {},
    });

    expect(
      getPiiPreviewText(normalized, {
        message: {
          id: 'msg-2',
          role: 'user',
          createdAt: 1,
          content: 'Original draft text',
        },
        modelId: 'claude-sonnet-4-6',
        provider: 'anthropic',
        userId: 'user-1',
        chatId: 'chat-1',
      })
    ).toBe('Redacted fallback text');
  });
});
