import {
  DEFAULT_MODEL,
  DEFAULT_VIDEO_MODEL,
  chatModels,
  getModel,
  resolveModelId,
} from '@/constants/models';

describe('mobile model catalog', () => {
  it('uses GPT-5.5 as the default while keeping GPT-5.4 selectable', () => {
    expect(DEFAULT_MODEL).toBe('gpt-5.5');
    expect(DEFAULT_VIDEO_MODEL).toBe('gpt-5.5');
    expect(chatModels.map((model) => model.id)).toContain('gpt-5.5');
    expect(chatModels.map((model) => model.id)).toContain('gpt-5.4');
    expect(getModel('gpt-5.5')).toMatchObject({
      provider: 'openai',
      supportsVision: true,
      supportsPdf: true,
      supportsWebSearch: true,
    });
  });

  it('normalizes legacy GPT ids to the current catalog', () => {
    expect(resolveModelId('gpt-5.1')).toBe('gpt-5.5');
    expect(resolveModelId('gpt-5.2')).toBe('gpt-5.5');
    expect(resolveModelId('gpt-5.3')).toBe('gpt-5.5');
    expect(resolveModelId('gpt-5.4-pro')).toBe('gpt-5.4');
  });
});
