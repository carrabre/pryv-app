import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SUPPORTED_MODEL_ID,
  getSupportedModel,
  getSupportedReasoningEfforts,
  GPT_REASONING_EFFORTS,
  normalizeSupportedModelSelection,
  SUPPORTED_MODEL_IDS,
} from '../src/models.ts';

test('supported model catalog advertises all 17 Dec 2026 models and not gpt-5.4-pro', () => {
  assert.equal(SUPPORTED_MODEL_IDS.length, 17);
  assert.equal(SUPPORTED_MODEL_IDS.map(String).includes('gpt-5.4-pro'), false);
});

test('GPT-6.2 Sol is the default model while GPT-6.3 Astra and other families are supported', () => {
  assert.equal(DEFAULT_SUPPORTED_MODEL_ID, 'gpt-6.2-sol');
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'gpt-6.3-astra'), true);
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'gpt-6.2-sol'), true);
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'gpt-6.1-terra'), true);
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'gpt-6-luna'), true);
  assert.equal(getSupportedModel('gpt-6.2-sol')?.supportsWebSearch, true);
});

test('Anthropic, Google, and xAI Dec 2026 models and legacy aliases work', () => {
  for (const id of ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6', 'gemini-helium', 'gemini-3.5-flash-lite']) {
    assert.equal(SUPPORTED_MODEL_IDS.map(String).includes(id), true, id);
  }
  assert.equal(SUPPORTED_MODEL_IDS.some((modelId) => modelId === 'claude-fable-5-2'), true);
  assert.equal(getSupportedModel('claude-opus-5')?.id, 'claude-opus-5-5');
  assert.equal(getSupportedModel('claude-opus-4-6')?.id, 'claude-opus-5-5');
  assert.equal(getSupportedModel('claude-sonnet-5')?.id, 'claude-sonnet-5-5');
  assert.equal(getSupportedModel('claude-sonnet-4-5')?.id, 'claude-sonnet-5-6');
  assert.equal(getSupportedModel('claude-fable-5')?.id, 'claude-fable-5-2');
  assert.equal(normalizeSupportedModelSelection('unknown-removed-model').modelId, undefined);
  assert.equal(getSupportedModel('claude-sonnet-5-6')?.supportsWebSearch, true);
  assert.equal(getSupportedModel('claude-opus-5-6')?.supportsWebSearch, true);
});

test('legacy gpt-5.4-pro requests normalize to gpt-6.2-sol with high reasoning', () => {
  const normalized = normalizeSupportedModelSelection('gpt-5.4-pro');

  assert.equal(normalized.modelId, 'gpt-6.2-sol');
  assert.deepEqual(normalized.reasoning, { effort: 'high' });
  assert.equal(normalized.invalidReasoning, false);
  assert.equal(getSupportedModel('gpt-5.4-pro')?.id, 'gpt-6.2-sol');
});

test('reasoning is validated per model capabilities', () => {
  const invalid = normalizeSupportedModelSelection('gpt-6.2-sol', { effort: 'minimal' });
  assert.equal(invalid.modelId, 'gpt-6.2-sol');
  assert.equal(invalid.invalidReasoning, true);

  const supported = normalizeSupportedModelSelection('gpt-6.2-sol', { effort: 'xhigh' });
  assert.equal(supported.modelId, 'gpt-6.2-sol');
  assert.deepEqual(supported.reasoning, { effort: 'xhigh' });

  const none = normalizeSupportedModelSelection('gpt-6.3-astra', { effort: 'none' });
  assert.equal(none.modelId, 'gpt-6.3-astra');
  assert.equal(none.invalidReasoning, false);
  assert.equal(none.reasoning, undefined);

  const claudeModel = normalizeSupportedModelSelection('claude-sonnet-5-6', { effort: 'high' });
  assert.equal(claudeModel.modelId, 'claude-sonnet-5-6');
  assert.equal(claudeModel.invalidReasoning, false);
  assert.deepEqual(claudeModel.reasoning, { effort: 'high' });

  assert.deepEqual(getSupportedReasoningEfforts('gemini-4-carbon'), ['low', 'medium', 'high']);
  assert.deepEqual(GPT_REASONING_EFFORTS, ['none', 'low', 'medium', 'high', 'xhigh']);
});
