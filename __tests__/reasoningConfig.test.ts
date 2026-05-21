import {
  buildReasoningConfig,
  getGpt54ReasoningEffort,
  normalizeModelAndReasoningSelection,
} from '@/lib/ai/reasoning';

describe('GPT reasoning helpers', () => {
  it('normalizes the legacy GPT-5.4 Pro alias to GPT-5.4 high reasoning', () => {
    expect(
      normalizeModelAndReasoningSelection({
        modelId: 'gpt-5.4-pro',
      })
    ).toEqual({
      modelId: 'gpt-5.4',
      reasoning: { effort: 'high' },
    });
  });

  it('drops reasoning for non-GPT models and defaults GPT models to none', () => {
    expect(
      normalizeModelAndReasoningSelection({
        modelId: 'claude-sonnet-4-6',
        reasoning: { effort: 'high' },
      })
    ).toEqual({
      modelId: 'claude-sonnet-4-6',
    });

    expect(getGpt54ReasoningEffort('gpt-5.5')).toBe('none');
    expect(buildReasoningConfig('claude-sonnet-4-6', 'high')).toBeUndefined();
    expect(buildReasoningConfig('gpt-5.5', 'none')).toBeUndefined();
    expect(buildReasoningConfig('gpt-5.4', 'none')).toBeUndefined();
    expect(buildReasoningConfig('gpt-5.5', 'medium')).toEqual({ effort: 'medium' });
    expect(buildReasoningConfig('gpt-5.4', 'medium')).toEqual({ effort: 'medium' });
  });
});
