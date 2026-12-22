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
  if (!placeholder) {
    return 'UNKNOWN';
  }

  // Common placeholder shape: <ENTITY_TYPE_1>. A type may hold digits, as in <CREDIT_CARD_LAST4_1>.
  let match = placeholder.match(/<([A-Z][A-Z0-9_]*)_\d+>/);
  if (match) {
    return (match[1] as PiiEntity) || 'UNKNOWN';
  }

  // Tolerant fallbacks: allow missing angle brackets or alternate delimiters.
  match = placeholder.match(/\b([A-Z][A-Z0-9_]*)_\d+\b/);
  if (!match) {
    return 'UNKNOWN';
  }
  return (match[1] as PiiEntity) || 'UNKNOWN';
};

export interface PiiRedactionCount {
  entityType: DetectedPiiEntity;
  label: string;
  count: number;
}

/**
 * Summarize a list of placeholder keys into redaction counts (type + count).
 * Safe to display: includes no raw PII values.
 */
export const summarizePiiPlaceholders = (placeholders: string[]): PiiRedactionCount[] => {
  if (!placeholders || placeholders.length === 0) {
    return [];
  }

  const counts = placeholders.reduce<Record<string, number>>((acc, placeholder) => {
    const entityType = extractEntityTypeFromPlaceholder(placeholder);
    const key = entityType;
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  return Object.entries(counts)
    .map(([entityType, count]) => {
      const typed = (entityType as DetectedPiiEntity) || 'UNKNOWN';
      return {
        entityType: typed,
        label: formatEntityLabel(typed),
        count,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
};

export const hydrateContentWithPii = (
  content: string,
  replacements?: Record<string, string>,
  keepLabel?: (label: string, start: number) => boolean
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
    if (typeof replacementValue === 'undefined' || keepLabel?.(placeholder, match.index)) {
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

const LABEL = /<\w+_\d+>/g;
const ADDRESS_LOOKBACK = 2048;

/** Whether the label at `start` stands inside an address that a reader of the answer could open. */
function isInsideAddress(content: string, label: string, start: number) {
  let wordStart = start;
  while (wordStart > 0 && start - wordStart < ADDRESS_LOOKBACK && !/\s/.test(content[wordStart - 1])) wordStart -= 1;
  const word = content.slice(wordStart, start);
  // [text](<an address with spaces ...
  const before = content.slice(Math.max(0, start - ADDRESS_LOOKBACK), start);
  const bracket = before.lastIndexOf('](<');
  const inBrackets = bracket >= 0 && !/[>\n]/.test(before.slice(bracket + 3).replace(LABEL, ''));
  if (!inBrackets && !/\]\(|\]:|\/\/|www\.|mailto:|tel:|sms:/i.test(word)) return false;
  // The user's own link, and the recipient of a mail or phone link, are the whole address.
  const after = content[start + label.length] ?? ' ';
  const isOwnLink = /^<URL_\d+>$/.test(label) && /(?:^|\()<?(?:https?:\/\/)?$/i.test(word) && /[\s>)]/.test(after);
  const isRecipient = (/mailto:$/i.test(word) ? /^<EMAIL\w*>$/ : /(?:tel|sms):$/i.test(word) ? /^<PHONE\w*>$/ : /^$/).test(label);
  return !isOwnLink && !(isRecipient && /[\s>)?]/.test(after));
}

/**
 * An answer with its real values, except inside the address of a link or image: the model, or a page
 * it read, chose that address, and opening it would send the value there. The enclave follows the
 * same rule. A label that stays here is still shown with its value where it is visible text.
 */
export const hydrateAnswerWithPii = (content: string, replacements?: Record<string, string>) =>
  hydrateContentWithPii(content, replacements, (label, start) => isInsideAddress(content, label, start));

/** The text as the model wrote it, with labels, and what each label stands for. */
export const labelPiiSegments = (content: string, segments: readonly PiiSegment[] = []) => {
  const values: Record<string, string> = {};
  let text = '';
  let end = 0;
  for (const segment of [...segments].sort((a, b) => a.start - b.start)) {
    if (segment.start < end || content.slice(segment.start, segment.end) !== segment.value) continue;
    text += content.slice(end, segment.start) + segment.placeholder;
    values[segment.placeholder] = segment.value;
    end = segment.end;
  }
  return { text: text + content.slice(end), values };
};
