import type { PiiEntity } from '@/constants/pii';
import { entityLabels } from '@/constants/pii';

const PLACEHOLDER_REGEX = /[.*+?^${}()|[\]\\]/g;

const escapeRegExp = (value: string) => value.replace(PLACEHOLDER_REGEX, '\\$&');

export type DetectedPiiEntity = PiiEntity | 'UNKNOWN';

export interface PiiSegment {
  placeholder: string;
  value: string;
  entityType: DetectedPiiEntity;
  label: string;
  start: number;
  end: number;
}

export interface HydratedPiiResult {
  text: string;
  segments: PiiSegment[];
}

const formatEntityLabel = (entityType: DetectedPiiEntity): string => {
  if (entityType === 'UNKNOWN') {
    return 'Sensitive Data';
  }

  return (
    entityLabels[entityType] ??
    entityType
      .toLowerCase()
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  );
};

const extractEntityTypeFromPlaceholder = (placeholder: string): DetectedPiiEntity => {
  const match = placeholder.match(/<([A-Z_]+)_\d+>/);
  if (!match) {
    return 'UNKNOWN';
  }
  return (match[1] as PiiEntity) || 'UNKNOWN';
};

export const hydrateContentWithPii = (
  content: string,
  replacements?: Record<string, string>
): HydratedPiiResult => {
  if (!content || !replacements || Object.keys(replacements).length === 0) {
    return { text: content, segments: [] };
  }

  const placeholders = Object.keys(replacements)
    .filter((placeholder) => placeholder)
    .map((placeholder) => escapeRegExp(placeholder));

  if (placeholders.length === 0) {
    return { text: content, segments: [] };
  }

  const matcher = new RegExp(placeholders.join('|'), 'g');
  const segments: PiiSegment[] = [];
  let result = '';
  let lastIndex = 0;
  let outputIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = matcher.exec(content)) !== null) {
    const placeholder = match[0];
    const replacementValue = replacements[placeholder];
    if (typeof replacementValue === 'undefined') {
      const originalText = content.slice(lastIndex, match.index + placeholder.length);
      result += originalText;
      outputIndex += originalText.length;
      lastIndex = match.index + placeholder.length;
      continue;
    }

    const precedingText = content.slice(lastIndex, match.index);
    result += precedingText;
    outputIndex += precedingText.length;

    const entityType = extractEntityTypeFromPlaceholder(placeholder);
    const label = formatEntityLabel(entityType);
    const start = outputIndex;
    result += replacementValue;
    outputIndex += replacementValue.length;

    segments.push({
      placeholder,
      value: replacementValue,
      entityType,
      label,
      start,
      end: outputIndex,
    });

    lastIndex = match.index + placeholder.length;
  }

  result += content.slice(lastIndex);

  return {
    text: result,
    segments,
  };
};


