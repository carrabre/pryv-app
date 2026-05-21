import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SUPPORTED_MODEL_ID,
  getSupportedModel,
  GPT_REASONING_EFFORTS,
  normalizeSupportedModelSelection,
  SUPPORTED_MODEL_IDS,
} from '../src/models.ts';

test('supported model catalog no longer advertises gpt-5.4-pro', () => {
  assert.equal(SUPPORTED_MODEL_IDS.map(String).includes('gpt-5.4-pro'), false);
});

test('GPT-5.5 is the default model while GPT-5.4 remains supported', () => {
  assert.equal(DEFAULT_SUPPORTED_MODEL_ID, 'gpt-5.5');
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'gpt-5.5'), true);
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'gpt-5.4'), true);
  assert.equal(getSupportedModel('gpt-5.5')?.supportsWebSearch, true);
});

test('Claude Opus 4.7 is supported and removed Claude Opus 4.6 is rejected', () => {
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'claude-opus-4-7'), true);
  assert.equal(SUPPORTED_MODEL_IDS.map(String).includes('claude-opus-4-6'), false);
  assert.equal(getSupportedModel('claude-opus-4-7')?.id, 'claude-opus-4-7');
  assert.equal(getSupportedModel('claude-opus-4-6'), undefined);
  assert.equal(normalizeSupportedModelSelection('claude-opus-4-6').modelId, undefined);
  assert.equal(getSupportedModel('claude-sonnet-4-6')?.supportsWebSearch, false);
  assert.equal(getSupportedModel('claude-opus-4-7')?.supportsWebSearch, false);
});

test('legacy gpt-5.4-pro requests normalize to gpt-5.4 with high reasoning', () => {
  const normalized = normalizeSupportedModelSelection('gpt-5.4-pro');

  assert.equal(normalized.modelId, 'gpt-5.4');
  assert.deepEqual(normalized.reasoning, { effort: 'high' });
  assert.equal(normalized.invalidReasoning, false);
  assert.equal(getSupportedModel('gpt-5.4-pro')?.id, 'gpt-5.4');
});

test('invalid GPT reasoning is rejected while non-GPT models ignore reasoning', () => {
  const invalid = normalizeSupportedModelSelection('gpt-5.5', { effort: 'minimal' });
  assert.equal(invalid.modelId, 'gpt-5.5');
  assert.equal(invalid.invalidReasoning, true);

  const supported = normalizeSupportedModelSelection('gpt-5.4', { effort: 'xhigh' });
  assert.equal(supported.modelId, 'gpt-5.4');
  assert.deepEqual(supported.reasoning, { effort: 'xhigh' });

  const none = normalizeSupportedModelSelection('gpt-5.5', { effort: 'none' });
  assert.equal(none.modelId, 'gpt-5.5');
  assert.equal(none.invalidReasoning, false);
  assert.equal(none.reasoning, undefined);

  const otherModel = normalizeSupportedModelSelection('claude-sonnet-4-6', { effort: 'high' });
  assert.equal(otherModel.modelId, 'claude-sonnet-4-6');
  assert.equal(otherModel.invalidReasoning, false);
  assert.equal(otherModel.reasoning, undefined);

  assert.deepEqual(GPT_REASONING_EFFORTS, ['none', 'low', 'medium', 'high', 'xhigh']);
});
