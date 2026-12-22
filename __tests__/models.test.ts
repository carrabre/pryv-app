import {
  DEFAULT_MODEL,
  DEFAULT_VIDEO_MODEL,
  chatModels,
  getModel,
  resolveModelId,
} from '@/constants/models';

describe('mobile model catalog', () => {
  it('uses GPT-6.2 Sol as the default and includes all 17 Dec 2026 models', () => {
    expect(DEFAULT_MODEL).toBe('gpt-6.2-sol');
    expect(DEFAULT_VIDEO_MODEL).toBe('gpt-6.2-sol');
    expect(chatModels).toHaveLength(17);
    expect(chatModels.map((model) => model.id)).toContain('gpt-6.3-astra');
    expect(chatModels.map((model) => model.id)).toContain('gpt-6.2-sol');
    expect(getModel('gpt-6.2-sol')).toMatchObject({
      provider: 'openai',
      supportsVision: true,
      supportsPdf: true,
      supportsWebSearch: true,
    });
  });

  it('normalizes legacy GPT, Claude, Gemini, and Grok ids to the Dec 2026 catalog', () => {
    expect(resolveModelId('gpt-5.1')).toBe('gpt-6.2-sol');
    expect(resolveModelId('gpt-5.2')).toBe('gpt-6.2-sol');
    expect(resolveModelId('gpt-5.3')).toBe('gpt-6.2-sol');
    expect(resolveModelId('gpt-5.4-pro')).toBe('gpt-6.2-sol');
    expect(resolveModelId('gpt-5.5')).toBe('gpt-6.2-sol');
    expect(resolveModelId('claude-opus-4-7')).toBe('claude-opus-5-5');
    expect(resolveModelId('claude-sonnet-4-5')).toBe('claude-sonnet-5-6');
    expect(resolveModelId('gemini-3.1-pro-preview')).toBe('gemini-helium');
    expect(resolveModelId('grok-4-1-fast-reasoning')).toBe('grok-4.3');
  });
});
