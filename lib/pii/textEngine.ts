import type { PiiConfig } from '@/lib/pii/types';

const parseModelScoreThreshold = (value: string | undefined) => {
  const raw = value?.trim();
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(1, Math.max(0, parsed));
};

export function buildPiiTextConfig(redactText: boolean): PiiConfig['text'] | undefined {
  if (!redactText) return undefined;

  const engine = process.env.EXPO_PUBLIC_PII_TEXT_REDACTION_ENGINE?.trim().toLowerCase();
  if (engine !== 'model') return undefined;

  const scoreThreshold = parseModelScoreThreshold(process.env.EXPO_PUBLIC_PII_MODEL_SCORE_THRESHOLD);
  return scoreThreshold == null ? { engine: 'model' } : { engine: 'model', scoreThreshold };
}
