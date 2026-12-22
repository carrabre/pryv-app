import {
  buildReasoningConfig,
  getGpt54ReasoningEffort,
  getSupportedReasoningEfforts,
  normalizeModelAndReasoningSelection,
} from '@/lib/ai/reasoning';
import { chatModels } from '@/constants/models';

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
        modelId: 'claude-sonnet-5-6',
        reasoning: { effort: 'high' },
      })
    ).toEqual({
      modelId: 'claude-sonnet-5-6',
      reasoning: { effort: 'high' },
    });

    expect(getGpt54ReasoningEffort('gpt-6.2-sol')).toBe('low');
    expect(buildReasoningConfig('claude-sonnet-5-6', 'high')).toEqual({ effort: 'high' });
    expect(buildReasoningConfig('gemini-4-carbon', 'xhigh')).toBeUndefined();
    expect(buildReasoningConfig('gpt-6.2-sol', 'none')).toBeUndefined();
    expect(buildReasoningConfig('gpt-6.3-astra', 'none')).toBeUndefined();
    expect(buildReasoningConfig('gpt-6.2-sol', 'medium')).toEqual({ effort: 'medium' });
    expect(buildReasoningConfig('gpt-6.3-astra', 'max')).toEqual({ effort: 'max' });
  });

  it('sends the level that the selector shows, also when nothing was chosen', () => {
    for (const { id } of chatModels) {
      const levels = getSupportedReasoningEfforts(id);
      // "none" would send no setting, and the provider would think at its own level.
      expect(levels).not.toContain('none');
      for (const chosen of [undefined, { effort: 'none' }, { effort: 'max' }, { effort: 'low' }]) {
        const shown = getGpt54ReasoningEffort(id, chosen);
        expect(levels).toContain(shown);
        expect(buildReasoningConfig(id, shown)).toEqual({ effort: shown });
      }
    }
  });
});
