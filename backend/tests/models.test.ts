import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getSupportedModel,
  GPT_5_4_REASONING_EFFORTS,
  normalizeSupportedModelSelection,
  SUPPORTED_MODEL_IDS,
} from '../src/models.ts';

test('supported model catalog no longer advertises gpt-5.4-pro', () => {
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'gpt-5.4-pro'), false);
});

test('legacy gpt-5.4-pro requests normalize to gpt-5.4 with high reasoning', () => {
  const normalized = normalizeSupportedModelSelection('gpt-5.4-pro');

  assert.equal(normalized.modelId, 'gpt-5.4');
  assert.deepEqual(normalized.reasoning, { effort: 'high' });
  assert.equal(normalized.invalidReasoning, false);
  assert.equal(getSupportedModel('gpt-5.4-pro')?.id, 'gpt-5.4');
});

test('invalid GPT-5.4 reasoning is rejected while non-GPT models ignore reasoning', () => {
  const invalid = normalizeSupportedModelSelection('gpt-5.4', { effort: 'minimal' });
  assert.equal(invalid.modelId, 'gpt-5.4');
  assert.equal(invalid.invalidReasoning, true);

  const otherModel = normalizeSupportedModelSelection('claude-sonnet-4-6', { effort: 'high' });
  assert.equal(otherModel.modelId, 'claude-sonnet-4-6');
  assert.equal(otherModel.invalidReasoning, false);
  assert.equal(otherModel.reasoning, undefined);

  assert.deepEqual(GPT_5_4_REASONING_EFFORTS, ['none', 'low', 'medium', 'high', 'xhigh']);
});
