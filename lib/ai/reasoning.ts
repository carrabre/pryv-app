import { DEFAULT_MODEL, resolveModelId, type ModelId } from '@/constants/models';

export const GPT_5_4_MODEL_ID = 'gpt-5.4' as const;
export const LEGACY_GPT_5_4_PRO_MODEL_ID = 'gpt-5.4-pro' as const;
export const DEFAULT_GPT_5_4_REASONING_EFFORT = 'none' as const;
export const GPT_5_4_REASONING_EFFORTS = [
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
] as const;

export type Gpt54ReasoningEffort = (typeof GPT_5_4_REASONING_EFFORTS)[number];

export interface ReasoningConfig {
  effort: Gpt54ReasoningEffort;
}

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

  return { effort };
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

  if (rawModelId === LEGACY_GPT_5_4_PRO_MODEL_ID) {
    return {
      modelId: GPT_5_4_MODEL_ID,
      reasoning: { effort: 'high' },
    };
  }

  const modelId = resolveModelId(rawModelId);
  return {
    modelId,
    ...(modelId === GPT_5_4_MODEL_ID
      ? { reasoning: normalizeReasoningConfig(args.reasoning) }
      : {}),
  };
}

export function getGpt54ReasoningEffort(
  modelId: unknown,
  reasoning?: unknown
): Gpt54ReasoningEffort {
  if (modelId === LEGACY_GPT_5_4_PRO_MODEL_ID) {
    return 'high';
  }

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

  return resolvedModelId === GPT_5_4_MODEL_ID ? { effort } : undefined;
}
