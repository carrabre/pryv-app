import { DEFAULT_MODEL, Models, resolveModelId, type ModelId } from '@/constants/models';

export const GPT_5_5_MODEL_ID = 'gpt-6.3-astra' as const;
export const GPT_5_4_MODEL_ID = 'gpt-6.2-sol' as const;
export const LEGACY_GPT_5_4_PRO_MODEL_ID = 'gpt-5.4-pro' as const;
// Sent when nothing is chosen, as on the web. Sending nothing would leave it to the provider, which
// uses medium or high for most models.
export const DEFAULT_GPT_5_4_REASONING_EFFORT = 'low' as const;
export const GPT_5_4_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;
export const GPT_REASONING_EFFORTS = GPT_5_4_REASONING_EFFORTS;

export type Gpt54ReasoningEffort = (typeof GPT_REASONING_EFFORTS)[number];
export const GPT_REASONING_MODEL_IDS = Object.keys(Models) as readonly ModelId[];

export interface ReasoningConfig {
  effort: Gpt54ReasoningEffort;
}

export function getSupportedReasoningEfforts(modelId?: unknown): readonly Gpt54ReasoningEffort[] {
  const resolved = resolveModelId(
    typeof modelId === 'string' && modelId.trim().length > 0 ? modelId : DEFAULT_MODEL
  );
  return (Models[resolved]?.reasoningEfforts ?? GPT_REASONING_EFFORTS) as readonly Gpt54ReasoningEffort[];
}

export function isGpt54ReasoningEffort(value: unknown): value is Gpt54ReasoningEffort {
  return (
    typeof value === 'string' &&
    (GPT_REASONING_EFFORTS as readonly string[]).includes(value)
  );
}

export function normalizeReasoningConfig(
  reasoning: unknown,
  modelId?: unknown
): ReasoningConfig | undefined {
  if (!reasoning || typeof reasoning !== 'object' || Array.isArray(reasoning)) {
    return undefined;
  }

  const effort = (reasoning as { effort?: unknown }).effort;
  if (!isGpt54ReasoningEffort(effort) || effort === 'none') {
    return undefined;
  }
  const allowed = getSupportedReasoningEfforts(modelId);
  if (!(allowed as readonly string[]).includes(effort)) {
    return undefined;
  }

  return { effort };
}

export function isGptReasoningModelId(modelId: string): modelId is ModelId {
  return Boolean(resolveModelId(modelId));
}

export function normalizeModelAndReasoningSelection(args: {
  modelId: unknown;
  reasoning?: unknown;
}): {
  modelId: ModelId;
  reasoning?: ReasoningConfig;
} {
  const rawModelId =
    typeof args.modelId === 'string' && args.modelId.trim().length > 0
      ? args.modelId.trim()
      : DEFAULT_MODEL;

  if (rawModelId === 'gpt-5.4-pro') {
    return {
      modelId: 'gpt-6.2-sol',
      reasoning: normalizeReasoningConfig(args.reasoning, 'gpt-6.2-sol') ?? { effort: 'high' },
    };
  }
  if (rawModelId === 'gpt-5.5-pro') {
    return {
      modelId: 'gpt-6.3-astra',
      reasoning: normalizeReasoningConfig(args.reasoning, 'gpt-6.3-astra') ?? { effort: 'high' },
    };
  }

  const modelId = resolveModelId(rawModelId);
  return {
    modelId,
    ...(isGptReasoningModelId(modelId)
      ? { reasoning: normalizeReasoningConfig(args.reasoning, modelId) }
      : {}),
  };
}

export function getGpt54ReasoningEffort(
  modelId: unknown,
  reasoning?: unknown
): Gpt54ReasoningEffort {
  const normalized = normalizeModelAndReasoningSelection({ modelId, reasoning });
  return normalized.reasoning?.effort ?? DEFAULT_GPT_5_4_REASONING_EFFORT;
}

export function buildReasoningConfig(
  modelId: unknown,
  effort: Gpt54ReasoningEffort
): ReasoningConfig | undefined {
  const resolvedModelId = resolveModelId(
    typeof modelId === 'string' && modelId.trim().length > 0 ? modelId : DEFAULT_MODEL
  );

  if (!isGptReasoningModelId(resolvedModelId) || effort === 'none') {
    return undefined;
  }
  const allowed = getSupportedReasoningEfforts(resolvedModelId);
  if (!(allowed as readonly string[]).includes(effort)) {
    return undefined;
  }

  return { effort };
}
