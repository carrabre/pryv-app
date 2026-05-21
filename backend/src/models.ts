export type SupportedModelProvider = 'openai' | 'xai' | 'anthropic' | 'google';
export type Gpt54ReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh';

export interface ReasoningConfig {
  readonly effort: Gpt54ReasoningEffort;
}

export interface SupportedModel {
  readonly id: string;
  readonly name: string;
  readonly provider: SupportedModelProvider;
  readonly supportsVision: boolean;
  readonly supportsPdf: boolean;
  readonly supportsWebSearch: boolean;
}

export const SUPPORTED_MODELS_LAST_UPDATED = '2026-04-25';
export const GPT_5_5_MODEL_ID = 'gpt-5.5' as const;
export const GPT_5_4_MODEL_ID = 'gpt-5.4' as const;
export const LEGACY_GPT_5_4_PRO_MODEL_ID = 'gpt-5.4-pro' as const;
export const GPT_5_4_REASONING_EFFORTS = [
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
] as const satisfies readonly Gpt54ReasoningEffort[];
export const GPT_REASONING_EFFORTS = GPT_5_4_REASONING_EFFORTS;

export const SUPPORTED_MODELS = [
  {
    id: GPT_5_5_MODEL_ID,
    name: 'GPT 5.5',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
  },
  {
    id: GPT_5_4_MODEL_ID,
    name: 'GPT 5.4',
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
    supportsWebSearch: false,
  },
  {
    id: 'claude-opus-4-7',
    name: 'Claude Opus 4.7',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: false,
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

export const DEFAULT_SUPPORTED_MODEL_ID: SupportedModelId = GPT_5_5_MODEL_ID;

export const SUPPORTED_MODEL_IDS: SupportedModelId[] = SUPPORTED_MODELS.map((model) => model.id);
export const GPT_REASONING_MODEL_IDS = [
  GPT_5_5_MODEL_ID,
  GPT_5_4_MODEL_ID,
] as const satisfies readonly SupportedModelId[];

const supportedModelMap = new Map<SupportedModelId, SupportedModel>(
  SUPPORTED_MODELS.map((model) => [model.id, model] as const)
);

export function isGpt54ReasoningEffort(value: unknown): value is Gpt54ReasoningEffort {
  return (
    typeof value === 'string' &&
    (GPT_5_4_REASONING_EFFORTS as readonly string[]).includes(value)
  );
}

export function normalizeReasoningConfig(reasoning: unknown): ReasoningConfig | undefined {
  if (!reasoning || typeof reasoning !== 'object' || Array.isArray(reasoning)) {
    return undefined;
  }

  const effort = (reasoning as { effort?: unknown }).effort;
  if (!isGpt54ReasoningEffort(effort)) {
    return undefined;
  }

  if (effort === 'none') {
    return undefined;
  }

  return { effort };
}

export function isGptReasoningModelId(
  modelId: string
): modelId is (typeof GPT_REASONING_MODEL_IDS)[number] {
  return (GPT_REASONING_MODEL_IDS as readonly string[]).includes(modelId);
}

export function resolveSupportedModelId(modelId: string): SupportedModelId | undefined {
  const trimmed = String(modelId || '').trim();
  const normalized =
    trimmed === LEGACY_GPT_5_4_PRO_MODEL_ID ? GPT_5_4_MODEL_ID : trimmed;
  return isSupportedModelId(normalized) ? normalized : undefined;
}

export function normalizeSupportedModelSelection(
  modelId: string,
  reasoning?: unknown
): {
  modelId?: SupportedModelId;
  reasoning?: ReasoningConfig;
  invalidReasoning: boolean;
} {
  const trimmed = String(modelId || '').trim();

  if (trimmed === LEGACY_GPT_5_4_PRO_MODEL_ID) {
    return {
      modelId: GPT_5_4_MODEL_ID,
      reasoning: { effort: 'high' },
      invalidReasoning: false,
    };
  }

  const normalizedModelId = resolveSupportedModelId(trimmed);
  if (!normalizedModelId) {
    return { invalidReasoning: false };
  }

  if (!isGptReasoningModelId(normalizedModelId)) {
    return {
      modelId: normalizedModelId,
      invalidReasoning: false,
    };
  }

  if (reasoning == null) {
    return {
      modelId: normalizedModelId,
      invalidReasoning: false,
    };
  }

  const effort =
    typeof reasoning === 'object' && reasoning !== null && !Array.isArray(reasoning)
      ? (reasoning as { effort?: unknown }).effort
      : undefined;
  const normalizedReasoning = normalizeReasoningConfig(reasoning);
  if (!normalizedReasoning) {
    if (effort === 'none') {
      return {
        modelId: normalizedModelId,
        invalidReasoning: false,
      };
    }

    return {
      modelId: normalizedModelId,
      invalidReasoning: true,
    };
  }

  return {
    modelId: normalizedModelId,
    reasoning: normalizedReasoning,
    invalidReasoning: false,
  };
}

export function getSupportedModel(modelId: string): SupportedModel | undefined {
  const normalizedModelId = resolveSupportedModelId(modelId);
  return normalizedModelId ? supportedModelMap.get(normalizedModelId) : undefined;
}

export function isSupportedModelId(modelId: string): modelId is SupportedModelId {
  return supportedModelMap.has(modelId as SupportedModelId);
}
