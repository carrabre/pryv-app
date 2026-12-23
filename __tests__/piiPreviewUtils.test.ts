import { normalizePiiPreviewResponse } from '@/lib/pii/client';
import {
  extractPiiPreviewCsvSource,
  extractPiiPreviewPdfSource,
  getPiiPreviewText,
  isPiiPreviewCsvPart,
  isPiiPreviewPdfPart,
} from '@/utils/piiPreview';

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
        model_id: 'gpt-5.5',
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
      stateless: false,
      previewDigestSupported: false,
      encryptedChatV2: false,
      preview: {
        provider: 'openai',
        modelId: 'gpt-6.2-sol',
        reasoning: undefined,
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
        modelId: 'gpt-5.5',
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

  it('normalizes legacy GPT-5.4 Pro preview payloads to GPT-6.2 Sol high reasoning', () => {
    const normalized = normalizePiiPreviewResponse({
      draftId: 'draft-3',
      draftDigest: 'digest-3',
      expiresAt: 99999,
      preview: {
        provider: 'openai',
        modelId: 'gpt-5.4-pro',
        reasoning: {
          effort: 'high',
        },
        cleanPrompt: 'Review <EMAIL_ADDRESS_1>.',
        contentForModel: [],
      },
      piiParameters: {
        '<EMAIL_ADDRESS_1>': 'ada@example.com',
      },
    });

    expect(normalized.preview.modelId).toBe('gpt-6.2-sol');
    expect(normalized.preview.reasoning).toEqual({ effort: 'high' });
  });

  it('detects and normalizes CSV preview parts', () => {
    const csvPart = {
      type: 'input_csv',
      file_name: 'contacts.csv',
      text: 'name,email\nAda,<EMAIL_ADDRESS_1>',
      row_count: 2,
      column_count: 2,
      delimiter: ',',
    };

    expect(isPiiPreviewCsvPart(csvPart)).toBe(true);
    expect(extractPiiPreviewCsvSource(csvPart)).toEqual({
      omitted: false,
      text: 'name,email\nAda,<EMAIL_ADDRESS_1>',
      rowCount: 2,
      columnCount: 2,
      delimiter: ',',
      name: 'contacts.csv',
    });
  });

  it('preserves omitted CSV marker state', () => {
    expect(
      extractPiiPreviewCsvSource({
        omitted: true,
        file_name: 'contacts.csv',
        row_count: 10,
        column_count: 5,
      })
    ).toEqual({
      omitted: true,
      text: null,
      rowCount: 10,
      columnCount: 5,
      delimiter: null,
      name: 'contacts.csv',
    });
  });

  it('reads what the enclave says it sends besides the text', () => {
    const preview = (more: object) => normalizePiiPreviewResponse({ preview: { modelId: 'gpt-6.2-sol', ...more } });
    expect(preview({ urls: ['https://a.example/'], context: ' User: <PERSON_1> ' })).toMatchObject({ urls: ['https://a.example/'], context: 'User: <PERSON_1>' });
    expect(preview({ urls: null, context: null })).toMatchObject({ urls: [], context: '' });
    // An older enclave says nothing: piiPreview() then shows what the app sent.
    expect(preview({})).not.toHaveProperty('context');
  });

  it('does not classify an input_pdf part with file_name as a CSV part', () => {
    const pdfPart = {
      type: 'input_pdf' as const,
      file_name: 'document-1.pdf',
      base64: 'JVBERi0xLjQK',
    };
    expect(isPiiPreviewPdfPart(pdfPart)).toBe(true);
    expect(isPiiPreviewCsvPart(pdfPart)).toBe(false);
    expect(extractPiiPreviewPdfSource(pdfPart)).toEqual({
      omitted: false,
      url: null,
      base64: 'JVBERi0xLjQK',
      name: 'document-1.pdf',
    });
  });
});
