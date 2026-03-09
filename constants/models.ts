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

const MODEL_DESCRIPTIONS: Record<ModelId, string> = {
  'gpt-5.4': 'Default OpenAI model',
  'gpt-5.4-pro': 'OpenAI higher-reasoning model',
  'grok-4-1-fast-reasoning': 'xAI fast reasoning model',
  'claude-sonnet-4-6': 'Anthropic Sonnet model',
  'claude-opus-4-6': 'Anthropic Opus model',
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

export function getModel(id: ModelId): Model {
  return Models[id] || Models[DEFAULT_MODEL];
}

export const DEFAULT_VISION_MODEL: ModelId = DEFAULT_MODEL;
export const DEFAULT_PDF_MODEL: ModelId = DEFAULT_MODEL;
export const DEFAULT_WEB_SEARCH_MODEL: ModelId = DEFAULT_MODEL;
export const DEFAULT_VIDEO_MODEL: ModelId = DEFAULT_MODEL;

/**
 * Check if a model supports vision (image input)
 */
export function isVisionModel(id: ModelId): boolean {
  const model = getModel(id);
  return model.supportsVision;
}

/**
 * Check if a model supports PDF reading
 */
export function supportsPdf(id: ModelId): boolean {
  const model = getModel(id);
  return model.supportsPdf;
}

/**
 * Check if a model supports web search
 */
export function supportsWebSearch(id: ModelId): boolean {
  const model = getModel(id);
  return model.supportsWebSearch;
}

/**
 * Check if a model supports video summaries (provider must be vision-capable).
 */
export function supportsVideo(id: ModelId): boolean {
  const provider = getModel(id).provider;
  return provider === 'openai' || provider === 'anthropic' || provider === 'xai';
}

/**
 * Ensure the model has vision support, fallback to default vision model if not
 */
export function ensureVisionModel(id: ModelId): ModelId {
  if (isVisionModel(id)) {
    return id;
  }
  return DEFAULT_VISION_MODEL;
}
