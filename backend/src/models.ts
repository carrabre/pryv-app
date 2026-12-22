export type SupportedModelProvider = 'openai' | 'xai' | 'anthropic' | 'google';
// 'none' is accepted and means no setting: the provider then uses its own default, and most models
// still think. So no model lists it.
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type Gpt54ReasoningEffort = ReasoningEffort;

export interface ReasoningConfig {
  readonly effort: ReasoningEffort;
}

export interface SupportedModel {
  readonly id: string;
  readonly name: string;
  readonly provider: SupportedModelProvider;
  readonly supportsVision: boolean;
  readonly supportsPdf: boolean;
  readonly supportsWebSearch: boolean;
  readonly reasoningEfforts: readonly ReasoningEffort[];
}

export const SUPPORTED_MODELS_LAST_UPDATED = '2026-12-22';
export const DEFAULT_MODEL_ID = 'gpt-6.2-sol' as const;
export const GPT_5_5_MODEL_ID = 'gpt-6.3-astra' as const;
export const GPT_5_4_MODEL_ID = 'gpt-6.2-sol' as const;
export const LEGACY_GPT_5_4_PRO_MODEL_ID = 'gpt-5.4-pro' as const;
export const GPT_5_4_REASONING_EFFORTS = [
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
] as const satisfies readonly ReasoningEffort[];
export const ALL_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const satisfies readonly ReasoningEffort[];
export const GPT_REASONING_EFFORTS = GPT_5_4_REASONING_EFFORTS;

export const SUPPORTED_MODELS = [
  {
    id: 'gpt-6.3-astra',
    name: 'GPT 6.3 Astra',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'gpt-6.2-sol',
    name: 'GPT 6.2 Sol',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'gpt-6.1-terra',
    name: 'GPT 6.1 Terra',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'gpt-6-luna',
    name: 'GPT 6 Luna',
    provider: 'openai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'claude-fable-5-2',
    name: 'Claude Fable 5.2',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'claude-opus-5-6',
    name: 'Claude Opus 5.6',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'claude-sonnet-5-6',
    name: 'Claude Sonnet 5.6',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'claude-haiku-5-5',
    name: 'Claude Haiku 5.5',
    provider: 'anthropic',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  },
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high'] as const,
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] as const,
  },
  {
    id: 'gemini-helium',
    name: 'Gemini Helium',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['minimal', 'low', 'medium', 'high', 'xhigh'] as const,
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] as const,
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    provider: 'google',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['minimal', 'low', 'medium', 'high'] as const,
  },
  {
    id: 'grok-4.7',
    name: 'Grok 4.7',
    provider: 'xai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] as const,
  },
  {
    id: 'grok-4.3',
    name: 'Grok 4.3',
    provider: 'xai',
    supportsVision: true,
    supportsPdf: true,
    supportsWebSearch: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] as const,
  },
] as const satisfies readonly SupportedModel[];

export type SupportedModelId = (typeof SUPPORTED_MODELS)[number]['id'];

export const DEFAULT_SUPPORTED_MODEL_ID: SupportedModelId = DEFAULT_MODEL_ID;

export const SUPPORTED_MODEL_IDS: SupportedModelId[] = SUPPORTED_MODELS.map((model) => model.id);
export const GPT_REASONING_MODEL_IDS = SUPPORTED_MODEL_IDS;

export const LEGACY_MODEL_ALIASES: Record<string, SupportedModelId> = {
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
};

const supportedModelMap = new Map<SupportedModelId, SupportedModel>(
  SUPPORTED_MODELS.map((model) => [model.id, model] as const)
);

export function getSupportedReasoningEfforts(modelId?: string | null): readonly ReasoningEffort[] {
  const resolved = modelId ? resolveSupportedModelId(modelId) : DEFAULT_SUPPORTED_MODEL_ID;
  const entry = resolved ? supportedModelMap.get(resolved) : undefined;
  return entry?.reasoningEfforts ?? GPT_5_4_REASONING_EFFORTS;
}

export function isGpt54ReasoningEffort(value: unknown): value is ReasoningEffort {
  return (
    typeof value === 'string' &&
    (ALL_REASONING_EFFORTS as readonly string[]).includes(value)
  );
}

export function normalizeReasoningConfig(
  reasoning: unknown,
  modelId?: string | null
): ReasoningConfig | undefined {
  if (!reasoning || typeof reasoning !== 'object' || Array.isArray(reasoning)) {
    return undefined;
  }

  const effort = (reasoning as { effort?: unknown }).effort;
  if (typeof effort !== 'string' || effort === 'none') {
    return undefined;
  }
  const allowed = getSupportedReasoningEfforts(modelId);
  if (!(allowed as readonly string[]).includes(effort)) {
    return undefined;
  }

  return { effort: effort as ReasoningEffort };
}

export function isGptReasoningModelId(
  modelId: string
): modelId is (typeof GPT_REASONING_MODEL_IDS)[number] {
  const resolved = resolveSupportedModelId(modelId);
  return Boolean(resolved);
}

export function resolveSupportedModelId(modelId: string): SupportedModelId | undefined {
  const trimmed = String(modelId || '').trim();
  if (!trimmed) return undefined;
  const normalized = LEGACY_MODEL_ALIASES[trimmed] ?? trimmed;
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
  const normalizedModelId = resolveSupportedModelId(trimmed);
  if (!normalizedModelId) {
    return { invalidReasoning: false };
  }

  if (reasoning == null) {
    if (trimmed === 'gpt-5.4-pro' || trimmed === 'gpt-5.5-pro') {
      return {
        modelId: normalizedModelId,
        reasoning: { effort: 'high' },
        invalidReasoning: false,
      };
    }
    return {
      modelId: normalizedModelId,
      invalidReasoning: false,
    };
  }

  const effort =
    typeof reasoning === 'object' && reasoning !== null && !Array.isArray(reasoning)
      ? (reasoning as { effort?: unknown }).effort
      : undefined;
  if (effort === 'none') {
    return {
      modelId: normalizedModelId,
      invalidReasoning: false,
    };
  }

  const normalizedReasoning = normalizeReasoningConfig(reasoning, normalizedModelId);
  if (!normalizedReasoning) {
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
