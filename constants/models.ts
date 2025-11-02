/**
 * AI Model Configuration
 * Defines available models and their metadata
 */

export type ModelId =
  | 'gpt-5'
  | 'gemini-2.5-pro'
  | 'gemini-2.5-flash'
  | 'claude-sonnet-4-5'
  | 'gpt-5-pro'
  | 'grok-4';

export interface Model {
  id: ModelId;
  name: string;
  provider: 'openai' | 'google' | 'anthropic' | 'xai';
  supportsVision: boolean;
  description?: string;
}

export const Models: Record<ModelId, Model> = {
  'gpt-5': {
    id: 'gpt-5',
    name: 'GPT 5',
    provider: 'openai',
    supportsVision: true,
    description: 'Most capable GPT model',
  },
  'gemini-2.5-pro': {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    supportsVision: true,
    description: 'Google\'s most advanced model',
  },
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'google',
    supportsVision: true,
    description: 'Fast and efficient',
  },
  'claude-sonnet-4-5': {
    id: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    provider: 'anthropic',
    supportsVision: true,
    description: 'Anthropic\'s latest model',
  },
  'gpt-5-pro': {
    id: 'gpt-5-pro',
    name: 'GPT 5 Pro',
    provider: 'openai',
    supportsVision: true,
    description: 'Premium GPT model',
  },
  'grok-4': {
    id: 'grok-4',
    name: 'Grok 4',
    provider: 'xai',
    supportsVision: false,
    description: 'xAI\'s Grok model',
  },
};

export const chatModels: Model[] = Object.values(Models);

export function getModel(id: ModelId): Model {
  return Models[id] || Models['gpt-5'];
}

