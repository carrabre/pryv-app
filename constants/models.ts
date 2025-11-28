/**
 * AI Model Configuration
 * Defines available models and their metadata
 */

export type ModelId =
  | 'gpt-5'
  | 'gpt-5.1'
  | 'gemini-2.5-pro'
  | 'gemini-3-pro-preview'
  | 'claude-sonnet-4-5'
  | 'claude-opus-4-5'
  | 'gpt-5-pro'
  | 'grok-4'
  | 'grok-4-fast-reasoning'
  | 'grok-4-1-fast-reasoning';

export interface Model {
  id: ModelId;
  name: string;
  provider: 'openai' | 'google' | 'anthropic' | 'xai';
  supportsVision: boolean;
  supportsPdf: boolean;
  supportsWebSearch: boolean;
  devOnly?: boolean;
  description?: string;
}

export const Models: Record<ModelId, Model> = {
  'gpt-5': {
    id: 'gpt-5',
    name: 'GPT 5',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'Most capable GPT model',
  },
  'gpt-5.1': {
    id: 'gpt-5.1',
    name: 'GPT 5.1',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'Latest GPT model with improved reasoning',
  },
  'gemini-2.5-pro': {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'Google\'s most advanced model',
  },
  'gemini-3-pro-preview': {
    id: 'gemini-3-pro-preview',
    name: 'Gemini 3 Pro Preview',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'Preview of the forthcoming Gemini 3 Pro model',
  },
  'claude-sonnet-4-5': {
    id: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: false,
    description: 'Anthropic\'s latest model',
  },
  'claude-opus-4-5': {
    id: 'claude-opus-4-5',
    name: 'Claude Opus 4.5',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: false,
    description: 'Anthropic\'s frontier model',
  },
  'gpt-5-pro': {
    id: 'gpt-5-pro',
    name: 'GPT 5 Pro',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'Premium GPT model',
  },
  'grok-4': {
    id: 'grok-4',
    name: 'Grok 4',
    provider: 'xai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'xAI\'s Grok model',
  },
  'grok-4-fast-reasoning': {
    id: 'grok-4-fast-reasoning',
    name: 'Grok 4 Fast Reasoning',
    provider: 'xai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'Fast reasoning variant of Grok 4',
  },
  'grok-4-1-fast-reasoning': {
    id: 'grok-4-1-fast-reasoning',
    name: 'Grok 4.1 Fast Reasoning',
    provider: 'xai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    description: 'Latest Grok 4.1 fast reasoning model',
  },
};

export const chatModels: Model[] = Object.values(Models);

export function getModel(id: ModelId): Model {
  return Models[id] || Models['gpt-5.1'];
}

export const DEFAULT_VISION_MODEL: ModelId = 'gpt-5.1';
export const DEFAULT_PDF_MODEL: ModelId = 'claude-sonnet-4-5';
export const DEFAULT_WEB_SEARCH_MODEL: ModelId = 'gpt-5.1';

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
 * Ensure the model has vision support, fallback to default vision model if not
 */
export function ensureVisionModel(id: ModelId): ModelId {
  if (isVisionModel(id)) {
    return id;
  }
  return DEFAULT_VISION_MODEL;
}
