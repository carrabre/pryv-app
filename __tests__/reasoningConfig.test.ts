import {
  buildReasoningConfig,
  getGpt54ReasoningEffort,
  normalizeModelAndReasoningSelection,
} from '@/lib/ai/reasoning';

describe('reasoning helpers', () => {
  it('normalizes legacy GPT-5.4 Pro alias to GPT-6.2 Sol high reasoning', () => {
    expect(
      normalizeModelAndReasoningSelection({
        modelId: 'gpt-5.4-pro',
      })
    ).toEqual({
      modelId: 'gpt-6.2-sol',
      reasoning: { effort: 'high' },
    });
  });

  it('forwards valid per-model reasoning efforts and omits none', () => {
    expect(
      normalizeModelAndReasoningSelection({
        modelId: 'claude-sonnet-5-5',
        reasoning: { effort: 'high' },
      })
    ).toEqual({
      modelId: 'claude-sonnet-5-5',
      reasoning: { effort: 'high' },
    });

    expect(getGpt54ReasoningEffort('gpt-6.2-sol')).toBe('none');
    expect(buildReasoningConfig('claude-sonnet-5-5', 'high')).toEqual({ effort: 'high' });
    expect(buildReasoningConfig('gemini-4-carbon', 'xhigh')).toBeUndefined();
    expect(buildReasoningConfig('gpt-6.2-sol', 'none')).toBeUndefined();
    expect(buildReasoningConfig('gpt-6.3-astra', 'none')).toBeUndefined();
    expect(buildReasoningConfig('gpt-6.2-sol', 'medium')).toEqual({ effort: 'medium' });
    expect(buildReasoningConfig('gpt-6.3-astra', 'max')).toEqual({ effort: 'max' });
  });
});
