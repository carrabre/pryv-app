export type SupportedModelProvider = 'openai' | 'xai' | 'anthropic' | 'google';

export interface SupportedModel {
  id: string;
  name: string;
  provider: SupportedModelProvider;
  supportsVision: boolean;
  supportsPdf: boolean;
  supportsWebSearch: boolean;
}

export const SUPPORTED_MODELS_LAST_UPDATED = '2026-03-04';

export const SUPPORTED_MODELS: SupportedModel[] = [
  {
    id: 'gpt-5.2',
    name: 'GPT 5.2',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
  },
  {
    id: 'grok-4-1-fast-reasoning',
    name: 'Grok 4.1 Fast Reasoning',
    provider: 'xai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
  },
  {
    id: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
  },
  {
    id: 'claude-opus-4-6',
    name: 'Claude Opus 4.6',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
  },
  {
    id: 'gemini-3.1-pro-preview',
    name: 'Gemini 3.1 Pro Preview',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
  },
];

export const SUPPORTED_MODEL_IDS = SUPPORTED_MODELS.map((model) => model.id);

const supportedModelMap = new Map(
  SUPPORTED_MODELS.map((model) => [model.id, model] as const)
);

export function getSupportedModel(modelId: string): SupportedModel | undefined {
  return supportedModelMap.get(modelId);
}

export function isSupportedModelId(modelId: string): boolean {
  return supportedModelMap.has(modelId);
}
