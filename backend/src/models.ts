export type SupportedModelProvider = 'openai' | 'xai' | 'anthropic' | 'google';

export interface SupportedModel {
  readonly id: string;
  readonly name: string;
  readonly provider: SupportedModelProvider;
  readonly supportsVision: boolean;
  readonly supportsPdf: boolean;
  readonly supportsWebSearch: boolean;
}

export const SUPPORTED_MODELS_LAST_UPDATED = '2026-03-06';

export const SUPPORTED_MODELS = [
  {
    id: 'gpt-5.4',
    name: 'GPT 5.4',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
  },
  {
    id: 'gpt-5.4-pro',
    name: 'GPT 5.4 Pro',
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
    id: 'claude-sonnet-4-6',
    name: 'Claude Sonnet 4.6',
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
] as const satisfies readonly SupportedModel[];

export type SupportedModelId = (typeof SUPPORTED_MODELS)[number]['id'];

export const DEFAULT_SUPPORTED_MODEL_ID: SupportedModelId = 'gpt-5.4';

export const SUPPORTED_MODEL_IDS: SupportedModelId[] = SUPPORTED_MODELS.map((model) => model.id);

const supportedModelMap = new Map<SupportedModelId, SupportedModel>(
  SUPPORTED_MODELS.map((model) => [model.id, model] as const)
);

export function getSupportedModel(modelId: string): SupportedModel | undefined {
  return isSupportedModelId(modelId) ? supportedModelMap.get(modelId) : undefined;
}

export function isSupportedModelId(modelId: string): modelId is SupportedModelId {
  return supportedModelMap.has(modelId as SupportedModelId);
}
