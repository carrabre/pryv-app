/**
 * AI Model Configuration
 * Defines available models and their metadata
 */

import {
  DEFAULT_SUPPORTED_MODEL_ID,
  SUPPORTED_MODELS,
} from '../backend/src/models';

export type ModelId = (typeof SUPPORTED_MODELS)[number]['id'];

type SupportedFrontendModel = (typeof SUPPORTED_MODELS)[number];

export type Model = SupportedFrontendModel & {
  devOnly?: boolean;
  description?: string;
};

export const MODEL_ID_ALIASES = {
  'gpt-5.6': 'gpt-6.2-sol',
  'gpt-5.6-sol': 'gpt-6.2-sol',
  'gpt-5.5': 'gpt-6.2-sol',
  'gpt-5.5-pro': 'gpt-6.3-astra',
  'gpt-5.6-terra': 'gpt-6.2-sol',
  'gpt-5.4': 'gpt-6.2-sol',
  'gpt-5.3': 'gpt-6.2-sol',
  'gpt-5.2': 'gpt-6.2-sol',
  'gpt-5.1': 'gpt-6.2-sol',
  'gpt-5.4-pro': 'gpt-6.2-sol',
  'gpt-5.6-luna': 'gpt-6-luna',
  'gpt-5.4-mini': 'gpt-6-luna',
  'gpt-5.4-nano': 'gpt-6-luna',
  'claude-opus-5': 'claude-opus-5-5',
  'claude-opus-4-7': 'claude-opus-5-5',
  'claude-opus-4-6': 'claude-opus-5-5',
  'claude-opus-4-5': 'claude-opus-5-5',
  'claude-sonnet-5': 'claude-sonnet-5-5',
  'claude-sonnet-4-6': 'claude-sonnet-5-5',
  'claude-sonnet-4-5': 'claude-sonnet-5-6',
  'claude-fable-5': 'claude-fable-5-2',
  'gemini-3.1-pro-preview': 'gemini-helium',
  'gemini-3.1-pro': 'gemini-helium',
  'gemini-3-pro-preview': 'gemini-helium',
  'gemini-2.5-pro': 'gemini-helium',
  'gemini-3.8-flash': 'gemini-helium',
  'gemini-3-flash-preview': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'grok-4.6': 'grok-4.7',
  'grok-4.5': 'grok-4.7',
  'grok-4-1-fast-reasoning': 'grok-4.3',
  'grok-4-fast-reasoning': 'grok-4.3',
  'grok-4': 'grok-4.3',
} as const;

const MODEL_DESCRIPTIONS: Record<ModelId, string> = {
  'gpt-6.3-astra': 'OpenAI frontier reasoning model',
  'gpt-6.2-sol': 'OpenAI flagship multimodal model',
  'gpt-6.1-terra': 'OpenAI balanced reasoning and multimodal model',
  'gpt-6-luna': 'OpenAI fast lightweight model',
  'claude-fable-5-2': 'Anthropic frontier intelligence model',
  'claude-opus-5-6': 'Anthropic flagship reasoning model',
  'claude-opus-5-5': 'Anthropic previous Opus model',
  'claude-sonnet-5-6': 'Anthropic multimodal Sonnet model',
  'claude-sonnet-5-5': 'Anthropic previous Sonnet model',
  'claude-haiku-5-5': 'Anthropic instant lightweight model',
  'gemini-4-carbon': 'Google flagship Gemini model',
  'gemini-4-neon': 'Google versatile Gemini model',
  'gemini-helium': 'Google fast Gemini model',
  'gemini-4-hydrogen': 'Google previous fast Gemini model',
  'gemini-3.5-flash-lite': 'Google lowest-cost Gemini model',
  'grok-4.7': 'xAI flagship reasoning model',
  'grok-4.3': 'xAI fast reasoning model',
};

export const Models = Object.fromEntries(
  SUPPORTED_MODELS.map((model) => [
    model.id,
    {
      ...model,
      description: MODEL_DESCRIPTIONS[model.id],
    },
  ])
) as Record<ModelId, Model>;

export const chatModels: Model[] = SUPPORTED_MODELS.map((model) => Models[model.id]);

export const DEFAULT_MODEL: ModelId = DEFAULT_SUPPORTED_MODEL_ID;

export function resolveModelId(id: string): ModelId {
  const normalizedId =
    MODEL_ID_ALIASES[id as keyof typeof MODEL_ID_ALIASES] ?? id;
  return (normalizedId in Models ? normalizedId : DEFAULT_MODEL) as ModelId;
}

export function getModel(id: string): Model {
  return Models[resolveModelId(id)] || Models[DEFAULT_MODEL];
}

export const DEFAULT_VISION_MODEL: ModelId = DEFAULT_MODEL;
export const DEFAULT_PDF_MODEL: ModelId = DEFAULT_MODEL;
export const DEFAULT_WEB_SEARCH_MODEL: ModelId = DEFAULT_MODEL;
export const DEFAULT_VIDEO_MODEL: ModelId = DEFAULT_MODEL;

/**
 * Check if a model supports vision (image input)
 */
export function isVisionModel(id: string): boolean {
  const model = getModel(id);
  return model.supportsVision;
}

/**
 * Check if a model supports PDF reading
 */
export function supportsPdf(id: string): boolean {
  const model = getModel(id);
  return model.supportsPdf;
}

/**
 * Check if a model supports web search
 */
export function supportsWebSearch(id: string): boolean {
  const model = getModel(id);
  return model.supportsWebSearch;
}

/**
 * Check if a model supports video summaries (provider must be vision-capable).
 */
export function supportsVideo(id: string): boolean {
  const provider = getModel(id).provider;
  return provider === 'openai' || provider === 'anthropic' || provider === 'google' || provider === 'xai';
}

/**
 * Ensure the model has vision support, fallback to default vision model if not
 */
export function ensureVisionModel(id: string): ModelId {
  if (isVisionModel(id)) {
    return resolveModelId(id);
  }
  return DEFAULT_VISION_MODEL;
}
