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
  'gpt-5.1': 'gpt-5.5',
  'gpt-5.2': 'gpt-5.5',
  'gpt-5.3': 'gpt-5.5',
  'gpt-5.4-pro': 'gpt-5.4',
} as const;

const MODEL_DESCRIPTIONS: Record<ModelId, string> = {
  'gpt-5.5': 'OpenAI flagship model with configurable thinking',
  'gpt-5.4': 'Previous OpenAI flagship model with configurable thinking',
  'grok-4-1-fast-reasoning': 'xAI fast reasoning model',
  'claude-sonnet-4-6': 'Anthropic Sonnet model',
  'claude-opus-4-7': 'Anthropic Opus model',
  'gemini-3.1-pro-preview': 'Google Gemini preview model',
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
  return provider === 'openai' || provider === 'anthropic' || provider === 'xai';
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
