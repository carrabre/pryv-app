/**
 * PII Approval Modal
 * Preview and approve redacted payloads before sending.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Textarea';
import { CheckIcon, ChevronDownIcon, XIcon } from '@/components/icons';
import { hapticLight } from '@/utils/haptics';
import { hydrateContentWithPii } from '@/utils/piiSegments';
import { isAttachmentPlaceholder } from '@/utils/attachmentPlaceholders';
import {
  entityCategories,
  entityLabels,
  type PiiEntity,
  type PiiSettings,
} from '@/constants/pii';
import type {
  ContentPart,
  PiiPreviewResponse,
  PromptImageInput,
  PromptPdfInput,
  PromptRequestBase,
} from '@/lib/pii/types';

export interface PiiPreviewKnobs {
  redactText: boolean;
  redactImage: boolean;
  redactPdf: boolean;
  includeRedactedMedia: boolean;
  scoreThreshold: number;
  faceBlur: boolean;
  faceMethod: 'auto' | 'opencv';
  faceDetectionStrength: number;
  faceBlurStrength: number;
}

interface PiiApprovalModalProps {
  visible: boolean;
  onClose: () => void;
  onDontShowAgain: () => void;
  preview: PiiPreviewResponse | null;
  draftReq: PromptRequestBase | null;
  piiSettings: PiiSettings;
  isPreviewing: boolean;
  isApproving: boolean;
  isSending: boolean;
  errorMessage?: string | null;
  onRepreview: (nextSettings: PiiSettings, knobs: PiiPreviewKnobs, nextContent?: string) => void;
  onApproveAndSend: (payload: {
    redactedPrompt: string;
    hydratedPrompt: string;
    piiParameters?: Record<string, string>;
  }) => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const toFixed = (value: number, digits = 2) => value.toFixed(digits);

const PLACEHOLDER_PATTERN = /<([A-Z_]+)_(\d+)>/;
const PLACEHOLDER_GLOBAL_PATTERN = /<([A-Z_]+)_(\d+)>/g;
const PLACEHOLDER_VALUE_PATTERN = /^<([A-Z_]+)_(\d+)>$/;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parsePlaceholder = (placeholder: string) => {
  const match = placeholder.match(PLACEHOLDER_PATTERN);
  if (!match) return null;
  return {
    entityType: match[1],
    index: Number(match[2]),
  };
};

const extractPlaceholders = (content: string) => {
  if (!content) return [];
  const matches: string[] = [];
  let match: RegExpExecArray | null;
  const pattern = new RegExp(PLACEHOLDER_GLOBAL_PATTERN);
  while ((match = pattern.exec(content)) !== null) {
    matches.push(match[0]);
  }
  return matches;
};

const remapPlaceholders = (content: string, remap: Record<string, string>) => {
  if (!content) return content;
  const keys = Object.keys(remap);
  if (keys.length === 0) return content;
  const matcher = new RegExp(keys.map(escapeRegExp).join('|'), 'g');
  return content.replace(matcher, (match) => remap[match] ?? match);
};

const normalizePlaceholderToken = (value: string) =>
  value.replace(/[^A-Za-z0-9]+/g, '').toLowerCase();

const isPlaceholderLikeValue = (value: string, placeholder?: string) => {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  if (PLACEHOLDER_VALUE_PATTERN.test(trimmed)) return true;
  if (!placeholder) return false;
  return normalizePlaceholderToken(trimmed) === normalizePlaceholderToken(placeholder);
};

const normalizePreviewParameterKeys = (
  previewParameters: Record<string, string>,
  promptText: string,
  cachedParameters: Record<string, string>
) => {
  const placeholders = extractPlaceholders(promptText);
  const tokenToPlaceholder = new Map<string, string>();
  placeholders.forEach((placeholder) => {
    tokenToPlaceholder.set(normalizePlaceholderToken(placeholder), placeholder);
  });
  Object.keys(cachedParameters).forEach((placeholder) => {
    tokenToPlaceholder.set(normalizePlaceholderToken(placeholder), placeholder);
  });

  const normalized: Record<string, string> = {};
  Object.entries(previewParameters).forEach(([key, value]) => {
    const normalizedKey =
      tokenToPlaceholder.get(normalizePlaceholderToken(key)) ?? key;
    const existing = normalized[normalizedKey];
    if (typeof existing === 'undefined') {
      normalized[normalizedKey] = value;
      return;
    }
    const existingIsPlaceholder = isPlaceholderLikeValue(existing, normalizedKey);
    const incomingIsPlaceholder = isPlaceholderLikeValue(value, normalizedKey);
    if (existingIsPlaceholder && !incomingIsPlaceholder) {
      normalized[normalizedKey] = value;
    }
  });
  return normalized;
};

const normalizePreviewParameters = (
  previewParameters: Record<string, string>,
  cachedParameters: Record<string, string>
) => {
  const normalized: Record<string, string> = { ...previewParameters };
  Object.entries(previewParameters).forEach(([key, value]) => {
    if (typeof value !== 'string') return;
    const cachedValue = cachedParameters[key];
    if (!cachedValue || cachedValue === value) return;
    if (isPlaceholderLikeValue(value, key)) {
      normalized[key] = cachedValue;
    }
  });
  return normalized;
};

type PromptPart = { type: 'text' | 'placeholder'; value: string };

const splitPromptParts = (promptText: string): PromptPart[] => {
  if (!promptText) return [];
  const parts: PromptPart[] = [];
  let lastIndex = 0;
  const pattern = new RegExp(PLACEHOLDER_GLOBAL_PATTERN);
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(promptText)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: promptText.slice(lastIndex, match.index) });
    }
    parts.push({ type: 'placeholder', value: match[0] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < promptText.length) {
    parts.push({ type: 'text', value: promptText.slice(lastIndex) });
  }
  return parts;
};

const matchesLiteralAt = (content: string, start: number, literal: string) => {
  if (!literal) return true;
  if (content.startsWith(literal, start)) return true;
  const slice = content.slice(start, start + literal.length);
  return slice.toLowerCase() === literal.toLowerCase();
};

const findLiteralIndex = (content: string, start: number, literal: string) => {
  if (!literal) return start;
  const direct = content.indexOf(literal, start);
  if (direct !== -1) return direct;
  return content.toLowerCase().indexOf(literal.toLowerCase(), start);
};

const isSkippableLiteral = (value: string) => !/[A-Za-z0-9]/.test(value);

const findNextTextPart = (parts: PromptPart[], startIndex: number) => {
  for (let index = startIndex + 1; index < parts.length; index += 1) {
    const part = parts[index];
    if (part.type === 'text') {
      return { value: part.value, index };
    }
  }
  return null;
};

const hasPlaceholderAfter = (parts: PromptPart[], startIndex: number) => {
  for (let index = startIndex + 1; index < parts.length; index += 1) {
    if (parts[index].type === 'placeholder') {
      return true;
    }
  }
  return false;
};

const extractPlaceholderOccurrences = (promptText: string, rawPrompt: string) => {
  if (!promptText || !rawPrompt) return null;
  const parts = splitPromptParts(promptText);
  if (parts.length === 0) return null;

  const occurrences: Array<{ placeholder: string; value: string }> = [];
  let rawIndex = 0;

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part.type === 'text') {
      if (!part.value) continue;
      if (matchesLiteralAt(rawPrompt, rawIndex, part.value)) {
        rawIndex += part.value.length;
        continue;
      }
      const nextIndex = findLiteralIndex(rawPrompt, rawIndex, part.value);
      if (nextIndex === -1) {
        if (index === parts.length - 1 && isSkippableLiteral(part.value)) {
          return occurrences;
        }
        return null;
      }
      if (nextIndex > rawIndex && (index === 0 || parts[index - 1].type !== 'placeholder')) {
        return null;
      }
      rawIndex = nextIndex + part.value.length;
      continue;
    }

    const nextText = findNextTextPart(parts, index);
    if (!nextText) {
      occurrences.push({ placeholder: part.value, value: rawPrompt.slice(rawIndex) });
      rawIndex = rawPrompt.length;
      continue;
    }

    const nextIndex = findLiteralIndex(rawPrompt, rawIndex, nextText.value);
    if (nextIndex === -1) {
      if (!hasPlaceholderAfter(parts, nextText.index) && isSkippableLiteral(nextText.value)) {
        occurrences.push({ placeholder: part.value, value: rawPrompt.slice(rawIndex) });
        rawIndex = rawPrompt.length;
        continue;
      }
      return null;
    }
    occurrences.push({ placeholder: part.value, value: rawPrompt.slice(rawIndex, nextIndex) });
    rawIndex = nextIndex;
  }

  return occurrences;
};

const fillPreviewParametersFromRawPrompt = (
  promptText: string,
  rawPrompt: string,
  previewParameters: Record<string, string>,
  cachedParameters: Record<string, string>
) => {
  const occurrences = extractPlaceholderOccurrences(promptText, rawPrompt);
  if (!occurrences || occurrences.length === 0) {
    return previewParameters;
  }

  const nextParameters: Record<string, string> = { ...previewParameters };
  occurrences.forEach(({ placeholder, value }) => {
    if (!value) return;
    const existing = nextParameters[placeholder];
    if (existing && !isPlaceholderLikeValue(existing, placeholder)) {
      return;
    }
    const cachedValue = cachedParameters[placeholder];
    if (cachedValue && !isPlaceholderLikeValue(cachedValue, placeholder)) {
      nextParameters[placeholder] = cachedValue;
      return;
    }
    if (!isPlaceholderLikeValue(value, placeholder)) {
      nextParameters[placeholder] = value;
    }
  });

  return nextParameters;
};

const expandPreviewParametersFromRawPrompt = (
  promptText: string,
  rawPrompt: string,
  previewParameters: Record<string, string>,
  cachedParameters: Record<string, string>
) => {
  if (!promptText || !rawPrompt) {
    return { promptText, previewParameters };
  }

  const placeholderList = extractPlaceholders(promptText);
  const placeholderCounts = placeholderList.reduce<Record<string, number>>((acc, placeholder) => {
    acc[placeholder] = (acc[placeholder] ?? 0) + 1;
    return acc;
  }, {});
  const hasDuplicates = Object.values(placeholderCounts).some((count) => count > 1);
  if (!hasDuplicates) {
    return { promptText, previewParameters };
  }

  const occurrences = extractPlaceholderOccurrences(promptText, rawPrompt);
  if (!occurrences || occurrences.length === 0) {
    return { promptText, previewParameters };
  }

  const valuesByPlaceholder = occurrences.reduce<Record<string, string[]>>((acc, item) => {
    if (!acc[item.placeholder]) {
      acc[item.placeholder] = [];
    }
    acc[item.placeholder].push(item.value);
    return acc;
  }, {});

  const expandTargets = Object.entries(valuesByPlaceholder).filter(
    ([, values]) => new Set(values).size > 1
  );
  if (expandTargets.length === 0) {
    return { promptText, previewParameters };
  }

  const usedIndicesByType: Record<string, Set<number>> = {};
  const registerPlaceholder = (placeholder: string) => {
    const meta = parsePlaceholder(placeholder);
    if (!meta) return;
    if (!usedIndicesByType[meta.entityType]) {
      usedIndicesByType[meta.entityType] = new Set();
    }
    usedIndicesByType[meta.entityType].add(meta.index);
  };

  const uniquePlaceholders = new Set<string>([
    ...Object.keys(previewParameters),
    ...Object.keys(cachedParameters),
    ...placeholderList,
  ]);
  uniquePlaceholders.forEach(registerPlaceholder);

  const getNextIndex = (entityType: string) => {
    if (!usedIndicesByType[entityType]) {
      usedIndicesByType[entityType] = new Set();
    }
    const used = usedIndicesByType[entityType];
    let index = 1;
    while (used.has(index)) {
      index += 1;
    }
    used.add(index);
    return index;
  };

  const allocatePlaceholder = (entityType: string) => `<${entityType}_${getNextIndex(entityType)}>`;

  const valueMaps = new Map<string, Map<string, string>>();
  const expandedPlaceholders = new Set<string>();

  expandTargets.forEach(([placeholder, values]) => {
    const meta = parsePlaceholder(placeholder);
    if (!meta) return;
    const distinctValues = Array.from(new Set(values));
    const cachedValue = cachedParameters[placeholder];
    const retainedValue =
      cachedValue && distinctValues.includes(cachedValue) ? cachedValue : distinctValues[0];
    const map = new Map<string, string>();
    map.set(retainedValue, placeholder);
    expandedPlaceholders.add(placeholder);
    distinctValues.forEach((value) => {
      if (map.has(value)) return;
      const nextPlaceholder = allocatePlaceholder(meta.entityType);
      map.set(value, nextPlaceholder);
      expandedPlaceholders.add(nextPlaceholder);
    });
    valueMaps.set(placeholder, map);
  });

  if (valueMaps.size === 0) {
    return { promptText, previewParameters };
  }

  const parts = splitPromptParts(promptText);
  const expandedParameters: Record<string, string> = { ...previewParameters };
  let occurrenceIndex = 0;
  const rebuiltPrompt = parts
    .map((part) => {
      if (part.type === 'text') return part.value;
      const occurrence = occurrences[occurrenceIndex];
      occurrenceIndex += 1;
      if (!occurrence) return part.value;
      const map = valueMaps.get(occurrence.placeholder);
      const assigned = map?.get(occurrence.value) ?? occurrence.placeholder;
      if (
        expandedPlaceholders.has(assigned) ||
        typeof expandedParameters[assigned] === 'undefined'
      ) {
        expandedParameters[assigned] = occurrence.value;
      }
      return assigned;
    })
    .join('');

  return { promptText: rebuiltPrompt, previewParameters: expandedParameters };
};

const stabilizePiiPreview = (
  promptText: string,
  previewParameters: Record<string, string>,
  cachedParameters: Record<string, string>,
  reservedPlaceholders: Set<string>,
  rawPrompt?: string
) => {
  const normalizedPreviewParameters = normalizePreviewParameters(
    normalizePreviewParameterKeys(previewParameters, promptText, cachedParameters),
    cachedParameters
  );
  const hydratedPreviewParameters = rawPrompt
    ? fillPreviewParametersFromRawPrompt(
        promptText,
        rawPrompt,
        normalizedPreviewParameters,
        cachedParameters
      )
    : normalizedPreviewParameters;
  const expanded = rawPrompt
    ? expandPreviewParametersFromRawPrompt(
        promptText,
        rawPrompt,
        hydratedPreviewParameters,
        cachedParameters
      )
    : { promptText, previewParameters: hydratedPreviewParameters };

  const resolvedPromptText = expanded.promptText;
  const resolvedPreviewParameters = expanded.previewParameters;

  if (!resolvedPromptText || Object.keys(resolvedPreviewParameters).length === 0) {
    return {
      promptText: resolvedPromptText,
      parameters: cachedParameters,
    };
  }

  const activeCachedEntries = Object.entries(cachedParameters).filter(([key]) =>
    reservedPlaceholders.has(key)
  );
  const activeCachedParameters = Object.fromEntries(activeCachedEntries);

  const buckets: Record<string, string[]> = {};
  const usedIndicesByType: Record<string, Set<number>> = {};
  const markIndexUsed = (placeholder: string) => {
    const meta = parsePlaceholder(placeholder);
    if (!meta) return;
    if (!usedIndicesByType[meta.entityType]) {
      usedIndicesByType[meta.entityType] = new Set();
    }
    usedIndicesByType[meta.entityType].add(meta.index);
  };

  Object.keys(activeCachedParameters).forEach((placeholder) => {
    const meta = parsePlaceholder(placeholder);
    const entityType = meta?.entityType ?? 'UNKNOWN';
    const value = activeCachedParameters[placeholder];
    const bucketKey = `${entityType}|${value}`;
    if (!buckets[bucketKey]) {
      buckets[bucketKey] = [];
    }
    buckets[bucketKey].push(placeholder);
    markIndexUsed(placeholder);
  });

  Object.values(buckets).forEach((bucket) => {
    bucket.sort((a, b) => {
      const aIndex = parsePlaceholder(a)?.index ?? Number.MAX_SAFE_INTEGER;
      const bIndex = parsePlaceholder(b)?.index ?? Number.MAX_SAFE_INTEGER;
      return aIndex - bIndex;
    });
  });

  const usedPlaceholders = new Set<string>();
  const reservePlaceholder = (placeholder: string) => {
    usedPlaceholders.add(placeholder);
    markIndexUsed(placeholder);
  };

  const getNextIndex = (entityType: string) => {
    if (!usedIndicesByType[entityType]) {
      usedIndicesByType[entityType] = new Set();
    }
    const used = usedIndicesByType[entityType];
    let index = 1;
    while (used.has(index)) {
      index += 1;
    }
    used.add(index);
    return index;
  };

  const allocatePlaceholder = (entityType: string) => {
    const nextIndex = getNextIndex(entityType);
    return `<${entityType}_${nextIndex}>`;
  };

  const takeFromBucket = (bucketKey: string) => {
    const bucket = buckets[bucketKey];
    if (!bucket || bucket.length === 0) return null;
    while (bucket.length > 0) {
      const candidate = bucket.shift();
      if (candidate && !usedPlaceholders.has(candidate)) {
        return candidate;
      }
    }
    return null;
  };

  const reservedKeys = new Set(Object.keys(activeCachedParameters));
  const stableParameters: Record<string, string> = { ...activeCachedParameters };
  const placeholderRemap: Record<string, string> = {};

  Object.entries(resolvedPreviewParameters).forEach(([previewPlaceholder, value]) => {
    const meta = parsePlaceholder(previewPlaceholder);
    const entityType = meta?.entityType ?? 'UNKNOWN';
    const bucketKey = `${entityType}|${value}`;
    let stablePlaceholder = takeFromBucket(bucketKey);

    if (!stablePlaceholder) {
      const cachedValue = activeCachedParameters[previewPlaceholder];
      const isReserved = reservedKeys.has(previewPlaceholder);
      if (!isReserved || cachedValue === value) {
        stablePlaceholder = previewPlaceholder;
        if (usedPlaceholders.has(stablePlaceholder)) {
          stablePlaceholder = allocatePlaceholder(entityType);
        } else {
          markIndexUsed(stablePlaceholder);
        }
      } else {
        stablePlaceholder = allocatePlaceholder(entityType);
      }
    }

    placeholderRemap[previewPlaceholder] = stablePlaceholder;
    reservePlaceholder(stablePlaceholder);
    stableParameters[stablePlaceholder] = value;
  });

  const remappedPrompt = remapPlaceholders(resolvedPromptText, placeholderRemap);
  const mergedParameters = {
    ...cachedParameters,
    ...stableParameters,
  };

  return {
    promptText: remappedPrompt,
    parameters: mergedParameters,
  };
};

const cacheBustMediaUrl = (url: string, token: string) => {
  if (!token) return url;
  if (url.startsWith('data:')) return url;
  const joiner = url.includes('?') ? '&' : '?';
  return `${url}${joiner}v=${encodeURIComponent(token)}`;
};

const extractImageUrl = (imageUrl: unknown): { omitted: boolean; url: string | null } => {
  if (typeof imageUrl === 'string') return { omitted: false, url: imageUrl };
  if (typeof imageUrl !== 'object' || imageUrl == null) return { omitted: false, url: null };
  if ('omitted' in (imageUrl as any)) {
    return { omitted: Boolean((imageUrl as any).omitted), url: null };
  }
  const obj = imageUrl as any;
  const url =
    typeof obj.url === 'string'
      ? obj.url
      : typeof obj.uri === 'string'
      ? obj.uri
      : typeof obj.href === 'string'
      ? obj.href
      : null;
  return { omitted: false, url };
};

const extractPdfSource = (
  value: unknown
): { omitted: boolean; url: string | null; base64: string | null; name?: string } => {
  if (typeof value === 'string') {
    return { omitted: false, url: value, base64: null };
  }
  if (typeof value !== 'object' || value == null) {
    return { omitted: false, url: null, base64: null };
  }
  if ('omitted' in (value as any)) {
    return { omitted: Boolean((value as any).omitted), url: null, base64: null };
  }
  const obj = value as any;
  const url =
    typeof obj.url === 'string'
      ? obj.url
      : typeof obj.uri === 'string'
      ? obj.uri
      : typeof obj.href === 'string'
      ? obj.href
      : null;
  const base64 =
    typeof obj.base64 === 'string'
      ? obj.base64
      : typeof obj.data === 'string'
      ? obj.data
      : null;
  const name =
    typeof obj.fileName === 'string'
      ? obj.fileName
      : typeof obj.name === 'string'
      ? obj.name
      : undefined;
  return { omitted: false, url, base64, name };
};

const isImageContentPart = (part: ContentPart | null) => {
  if (!part || typeof part !== 'object') return false;
  const typed = part as any;
  if (typed.type === 'input_image' || typed.type === 'image' || typed.type === 'image_url') {
    return true;
  }
  return Boolean(
    typed.image_url ||
      typed.imageUrl ||
      typed.image ||
      typed.redacted_image_url ||
      typed.redactedImageUrl ||
      typed.image_url_redacted ||
      typed.original_image_url ||
      typed.originalImageUrl ||
      typed.image_url_original
  );
};

const isPdfContentPart = (part: ContentPart | null) => {
  if (!part || typeof part !== 'object') return false;
  const typed = part as any;
  if (typed.type === 'input_pdf' || typed.type === 'pdf' || typed.type === 'pdf_url') {
    return true;
  }
  return Boolean(
    typed.pdf_url ||
      typed.pdfUrl ||
      typed.pdf ||
      typed.redacted_pdf_url ||
      typed.redactedPdfUrl ||
      typed.original_pdf_url ||
      typed.originalPdfUrl
  );
};

export function PiiApprovalModal({
  visible,
  onClose,
  onDontShowAgain,
  preview,
  draftReq,
  piiSettings,
  isPreviewing,
  isApproving,
  isSending,
  errorMessage,
  onRepreview,
  onApproveAndSend,
}: PiiApprovalModalProps) {
  const background = useThemeColor({ light: '#111111', dark: '#111111' }, 'sheetBackground');
  const border = useThemeColor({ light: '#2C2C30', dark: '#2C2C30' }, 'border');
  const text = useThemeColor({ light: '#FFFFFF', dark: '#FFFFFF' }, 'text');
  const muted = useThemeColor({ light: '#959595', dark: '#959595' }, 'mutedForeground');
  const inputBackground = useThemeColor({ light: '#2A2A2A', dark: '#2A2A2A' }, 'inputBackground');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const destructive = useThemeColor({}, 'destructive');
  const card = useThemeColor({ light: '#171717', dark: '#171717' }, 'card');

  const [editableCleanPrompt, setEditableCleanPrompt] = useState('');
  const [baselinePrompt, setBaselinePrompt] = useState('');
  const [hasEditedPrompt, setHasEditedPrompt] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPiiParameters, setShowPiiParameters] = useState(false);
  const [revealOriginals, setRevealOriginals] = useState(false);
  const [imageViewModes, setImageViewModes] = useState<
    Record<number, 'original' | 'redacted'>
  >({});
  const [cachedPiiParameters, setCachedPiiParameters] = useState<Record<string, string>>({});
  const lastPreviewDigestRef = useRef<string | null>(null);
  const lastRepreviewPromptRef = useRef<string>('');
  const lastRepreviewRawPromptRef = useRef<string>('');
  const [previewNonce, setPreviewNonce] = useState('');
  const [zoomedImage, setZoomedImage] = useState<{ uri: string; label: string } | null>(null);

  const [localSkipAll, setLocalSkipAll] = useState(false);
  const [localEntities, setLocalEntities] = useState<PiiEntity[]>([]);
  const [localRedactText, setLocalRedactText] = useState(true);
  const [localRedactImage, setLocalRedactImage] = useState(true);
  const [localRedactPdf, setLocalRedactPdf] = useState(true);
  const [localIncludeRedactedMedia, setLocalIncludeRedactedMedia] = useState(true);
  const [localScoreThreshold, setLocalScoreThreshold] = useState(0.5);
  const [localFaceBlur, setLocalFaceBlur] = useState(true);
  const [localFaceMethod, setLocalFaceMethod] = useState<'auto' | 'opencv'>(
    __DEV__ ? 'opencv' : 'auto'
  );
  const [localFaceDetectionStrength, setLocalFaceDetectionStrength] = useState(0.85);
  const [localFaceBlurStrength, setLocalFaceBlurStrength] = useState(0.9);
  const [searchQuery, setSearchQuery] = useState('');

  const trimmedQuery = searchQuery.trim();
  const isSearching = trimmedQuery.length > 0;
  const draftMessageId = draftReq?.message?.id ?? '';

  useEffect(() => {
    if (!visible) {
      setCachedPiiParameters({});
      setBaselinePrompt('');
      lastPreviewDigestRef.current = null;
      lastRepreviewPromptRef.current = '';
      lastRepreviewRawPromptRef.current = '';
      return;
    }
    setCachedPiiParameters({});
    setBaselinePrompt('');
    lastPreviewDigestRef.current = null;
    lastRepreviewPromptRef.current = '';
    lastRepreviewRawPromptRef.current = '';
  }, [draftMessageId, visible]);

  useEffect(() => {
    if (!visible) return;

    setShowSettings(false);
    setShowPiiParameters(false);
    setRevealOriginals(false);
    setImageViewModes({});
    setSearchQuery('');

    setLocalSkipAll(piiSettings.skipAll);
    setLocalEntities(piiSettings.entities);
    setLocalIncludeRedactedMedia(
      (draftReq as any)?.piiConfig?.preview?.includeRedactedMedia ?? true
    );

    const skipConfig = (draftReq as any)?.skipPiiRedaction;
    if (skipConfig && typeof skipConfig === 'object') {
      setLocalRedactText(!skipConfig.text);
      setLocalRedactImage(!skipConfig.image);
      setLocalRedactPdf(!skipConfig.pdf);
    } else {
      setLocalRedactText(!piiSettings.skipAll);
      setLocalRedactImage(!piiSettings.skipAll);
      setLocalRedactPdf(!piiSettings.skipAll);
    }

    const faces = (draftReq as any)?.piiConfig?.image?.faces;
    setLocalFaceBlur(typeof faces?.blur === 'boolean' ? faces.blur : true);
    setLocalFaceMethod(
      __DEV__ ? 'opencv' : (faces?.method as 'auto' | 'opencv') || 'auto'
    );
    setLocalFaceDetectionStrength(
      typeof faces?.detectionStrength === 'number' ? faces.detectionStrength : 0.85
    );
    setLocalFaceBlurStrength(
      typeof faces?.blurStrength === 'number' ? faces.blurStrength : 0.9
    );

    const existingImageScore = (draftReq as any)?.piiConfig?.image?.scoreThreshold;
    const existingPdfScore = (draftReq as any)?.piiConfig?.pdf?.scoreThreshold;
    const existing =
      typeof existingImageScore === 'number' && Number.isFinite(existingImageScore)
        ? existingImageScore
        : typeof existingPdfScore === 'number' && Number.isFinite(existingPdfScore)
        ? existingPdfScore
        : 0.5;
    setLocalScoreThreshold(existing);
  }, [draftReq, piiSettings.entities, piiSettings.skipAll, visible]);

  useEffect(() => {
    if (!visible) return;
    setHasEditedPrompt(false);
  }, [visible]);

  useEffect(() => {
    if (visible) return;
    setZoomedImage(null);
  }, [visible]);

  useEffect(() => {
    if (!preview) return;
    const digest = preview?.draftDigest ?? preview?.draftId ?? '';
    const nonce =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setPreviewNonce(`${digest}-${nonce}`);
  }, [preview]);

  const previewPiiParameters = useMemo(() => {
    const params = preview?.piiParameters ?? (preview?.preview as any)?.piiParameters ?? {};
    if (!params || typeof params !== 'object') {
      return {};
    }
    return params as Record<string, string>;
  }, [preview]);
  const piiParameters = cachedPiiParameters;
  const piiParametersEntries = useMemo(
    () => Object.entries(piiParameters || {}),
    [piiParameters]
  );
  const hasPiiParameters = piiParametersEntries.length > 0;

  const contentForModel =
    preview?.preview?.contentForModel ?? (preview as any)?.contentForModel ?? null;
  const contentParts = Array.isArray(contentForModel)
    ? (contentForModel as ContentPart[])
    : null;
  const previewCleanPrompt = useMemo(() => {
    const cleanPrompt =
      (preview?.preview as any)?.cleanPrompt ?? (preview as any)?.cleanPrompt ?? null;
    return typeof cleanPrompt === 'string' ? cleanPrompt : null;
  }, [preview]);
  const previewPromptText = useMemo(() => {
    if (typeof contentForModel === 'string') {
      return contentForModel;
    }
    if (contentForModel && typeof contentForModel === 'object' && !Array.isArray(contentForModel)) {
      const directText = (contentForModel as any)?.text ?? (contentForModel as any)?.content;
      return typeof directText === 'string' ? directText : null;
    }
    if (!Array.isArray(contentForModel)) {
      return null;
    }
    const textPart = contentForModel.find(
      (part) => part?.type === 'input_text' || part?.type === 'text'
    );
    const textValue = (textPart as any)?.text ?? (textPart as any)?.content;
    return typeof textValue === 'string' ? textValue : null;
  }, [contentForModel]);
  const cleanPromptText = useMemo(() => {
    if (typeof previewCleanPrompt === 'string') {
      return previewCleanPrompt;
    }
    if (typeof previewPromptText === 'string') {
      return previewPromptText;
    }
    return '';
  }, [previewCleanPrompt, previewPromptText]);
  const promptDisplayText = useMemo(() => {
    if (!revealOriginals || !hasPiiParameters) {
      return editableCleanPrompt;
    }
    return hydrateContentWithPii(editableCleanPrompt, piiParameters).text;
  }, [editableCleanPrompt, hasPiiParameters, piiParameters, revealOriginals]);
  const promptNeedsRepreview = useMemo(() => {
    if (!preview) return false;
    return editableCleanPrompt !== baselinePrompt;
  }, [baselinePrompt, editableCleanPrompt, preview]);


  const draftImages = useMemo(
    () => ((draftReq as any)?.images ?? []) as PromptImageInput[],
    [draftReq]
  );
  const draftPdfs = useMemo(
    () => ((draftReq as any)?.pdfs ?? []) as PromptPdfInput[],
    [draftReq]
  );
  const hasImages = draftImages.length > 0;
  const hasPdfs = draftPdfs.length > 0;
  const imageParts = useMemo(
    () => (contentParts ?? []).filter((part) => isImageContentPart(part)),
    [contentParts]
  );
  const pdfParts = useMemo(
    () => (contentParts ?? []).filter((part) => isPdfContentPart(part)),
    [contentParts]
  );
  const imageItems = useMemo(
    () =>
      Array.from(
        { length: Math.max(imageParts.length, draftImages.length) },
        (_, index) => ({
          part: imageParts[index] ?? null,
          draft: draftImages[index] ?? null,
        })
      ),
    [draftImages, imageParts]
  );
  const pdfItems = useMemo(
    () =>
      Array.from({ length: Math.max(pdfParts.length, draftPdfs.length) }, (_, index) => ({
        part: pdfParts[index] ?? null,
        draft: draftPdfs[index] ?? null,
      })),
    [draftPdfs, pdfParts]
  );
  const hasMedia = imageItems.length > 0 || pdfItems.length > 0;

  useEffect(() => {
    if (!visible || hasEditedPrompt || preview) return;
    setEditableCleanPrompt(draftReq?.message?.content ?? '');
  }, [draftReq, hasEditedPrompt, preview, visible]);

  useEffect(() => {
    if (!visible || !preview) return;
    const digest = preview?.draftDigest ?? preview?.draftId ?? '';
    if (digest && lastPreviewDigestRef.current === digest) {
      return;
    }
    if (digest) {
      lastPreviewDigestRef.current = digest;
    }
    const nextPrompt = cleanPromptText;
    const fallback = draftReq?.message?.content ?? '';
    const resolvedPrompt =
      nextPrompt || (isAttachmentPlaceholder(fallback) ? fallback : '');
    const hasRepreviewPrompt = lastRepreviewPromptRef.current.length > 0;
    const reservedPlaceholders = hasRepreviewPrompt
      ? new Set(extractPlaceholders(lastRepreviewPromptRef.current))
      : new Set(Object.keys(cachedPiiParameters));
    const stabilized = stabilizePiiPreview(
      resolvedPrompt,
      previewPiiParameters,
      cachedPiiParameters,
      reservedPlaceholders,
      lastRepreviewRawPromptRef.current
    );
    setCachedPiiParameters(stabilized.parameters);
    setEditableCleanPrompt(stabilized.promptText);
    setBaselinePrompt(stabilized.promptText);
    setHasEditedPrompt(false);
  }, [cachedPiiParameters, cleanPromptText, draftReq, preview, previewPiiParameters, visible]);

  const matchesQuery = useMemo(() => {
    if (!isSearching) {
      return (_entity: PiiEntity) => true;
    }
    const needle = trimmedQuery.toLowerCase();
    return (entity: PiiEntity) => entityLabels[entity].toLowerCase().includes(needle);
  }, [isSearching, trimmedQuery]);

  const handlePromptChange = (nextValue: string) => {
    setHasEditedPrompt(true);
    setEditableCleanPrompt(nextValue);
  };

  const renderToggleRow = (
    label: string,
    description: string,
    value: boolean,
    onPress: () => void,
    disabled = false
  ) => (
    <TouchableOpacity
      onPress={() => {
        if (disabled) return;
        hapticLight();
        onPress();
      }}
      disabled={disabled}
      style={[styles.toggleRow, { opacity: disabled ? 0.5 : 1 }]}
    >
      <View
        style={[
          styles.checkbox,
          {
            borderColor: value ? brandBlue : inputBackground,
            backgroundColor: value ? brandBlue : inputBackground,
          },
        ]}
      >
        {value ? <CheckIcon size={14} color="#FFFFFF" /> : null}
      </View>
      <View style={styles.toggleTextWrap}>
        <Text style={[styles.toggleLabel, { color: text }]}>{label}</Text>
        <Text style={[styles.toggleDescription, { color: muted }]}>{description}</Text>
      </View>
    </TouchableOpacity>
  );

  const renderStepper = (
    label: string,
    value: number,
    onChange: (next: number) => void,
    step = 0.05,
    min = 0,
    max = 1
  ) => {
    const clamped = clamp(value, min, max);
    return (
      <View style={styles.stepperRow}>
        <View style={styles.stepperLabelWrap}>
          <Text style={[styles.toggleLabel, { color: text }]}>{label}</Text>
          <Text style={[styles.stepperValue, { color: muted }]}>{toFixed(clamped)}</Text>
        </View>
        <View style={styles.stepperControls}>
          <TouchableOpacity
            style={[styles.stepperButton, { borderColor: border }]}
            onPress={() => onChange(clamp(clamped - step, min, max))}
          >
            <Text style={[styles.stepperButtonText, { color: text }]}>-</Text>
          </TouchableOpacity>
          <View style={[styles.stepperTrack, { backgroundColor: border }]}>
            <View
              style={[
                styles.stepperFill,
                {
                  backgroundColor: brandBlue,
                  width: `${Math.round((clamped / max) * 100)}%`,
                },
              ]}
            />
          </View>
          <TouchableOpacity
            style={[styles.stepperButton, { borderColor: border }]}
            onPress={() => onChange(clamp(clamped + step, min, max))}
          >
            <Text style={[styles.stepperButtonText, { color: text }]}>+</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderEntityCategory = (title: string, entities: PiiEntity[]) => {
    const visibleEntities = entities.filter(matchesQuery);
    if (visibleEntities.length === 0) {
      return null;
    }

    return (
      <View key={title} style={styles.entityCategory}>
        <Text style={[styles.entityHeader, { color: muted }]}>
          {title}
        </Text>
        {visibleEntities.map((entity) => {
          const active = localEntities.includes(entity);
          return (
            <TouchableOpacity
              key={entity}
              style={[styles.entityRow, { opacity: localSkipAll ? 0.5 : 1 }]}
              onPress={() => {
                if (localSkipAll) return;
                hapticLight();
                setLocalEntities((prev) =>
                  prev.includes(entity)
                    ? prev.filter((item) => item !== entity)
                    : [...prev, entity]
                );
              }}
              disabled={localSkipAll}
            >
              <View
                style={[
                  styles.checkbox,
                  {
                    borderColor: active ? brandBlue : inputBackground,
                    backgroundColor: active ? brandBlue : inputBackground,
                  },
                ]}
              >
                {active ? <CheckIcon size={14} color="#FFFFFF" /> : null}
              </View>
              <Text style={[styles.entityLabel, { color: text }]}>
                {entityLabels[entity]}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  const handleRepreview = () => {
    if (!draftReq) return;

    const nextSettings: PiiSettings = {
      ...piiSettings,
      skipAll: localSkipAll,
      entities: localSkipAll ? [] : localEntities,
    };

    const hydratedPrompt = hydrateContentWithPii(
      editableCleanPrompt,
      cachedPiiParameters
    ).text;
    lastRepreviewPromptRef.current = editableCleanPrompt;
    lastRepreviewRawPromptRef.current = hydratedPrompt;
    const nextContent = promptNeedsRepreview ? hydratedPrompt : undefined;
    onRepreview(
      nextSettings,
      {
        redactText: localRedactText,
        redactImage: localRedactImage,
        redactPdf: localRedactPdf,
        includeRedactedMedia: localIncludeRedactedMedia,
        scoreThreshold: localScoreThreshold,
        faceBlur: localFaceBlur,
        faceMethod: localFaceMethod,
        faceDetectionStrength: localFaceDetectionStrength,
        faceBlurStrength: localFaceBlurStrength,
      },
      nextContent
    );
  };

  const handleOpenUrl = async (url: string) => {
    try {
      const supported = await Linking.canOpenURL(url);
      if (!supported) return;
      await Linking.openURL(url);
    } catch (error) {
      console.error('Failed to open URL', error);
    }
  };

  const renderImagePart = (
    part: ContentPart | null,
    draftImage: PromptImageInput | null,
    index: number
  ) => {
    const previewSource =
      (part as any)?.image_url ??
      (part as any)?.imageUrl ??
      (part as any)?.url ??
      (part as any)?.image ??
      null;
    let explicitOriginalSource =
      (part as any)?.original_image_url ??
      (part as any)?.originalImageUrl ??
      (part as any)?.image_url_original ??
      (part as any)?.original_url ??
      (part as any)?.original ??
      null;
    let redactedSource =
      (part as any)?.redacted_image_url ??
      (part as any)?.redactedImageUrl ??
      (part as any)?.image_url_redacted ??
      (part as any)?.redacted ??
      null;

    if (typeof previewSource === 'object' && previewSource) {
      const previewObj = previewSource as any;
      if (!redactedSource) {
        redactedSource =
          previewObj.redacted ?? previewObj.redacted_url ?? previewObj.redactedUrl ?? null;
      }
      if (!explicitOriginalSource) {
        explicitOriginalSource =
          previewObj.original ?? previewObj.original_url ?? previewObj.originalUrl ?? null;
      }
    }

    const originalSource =
      draftImage?.url ??
      explicitOriginalSource ??
      (redactedSource ? previewSource : null) ??
      previewSource;
    const resolvedRedactedSource = redactedSource ?? previewSource ?? null;

    const original = extractImageUrl(originalSource);
    const redacted = extractImageUrl(resolvedRedactedSource);

    const originalUrl = original.url
      ? cacheBustMediaUrl(original.url, previewNonce)
      : null;
    const redactedUrl = redacted.url
      ? cacheBustMediaUrl(redacted.url, previewNonce)
      : null;
    const activeMode =
      imageViewModes[index] ?? (redactedUrl || redacted.omitted ? 'redacted' : 'original');
    const showOriginal = activeMode === 'original';
    const activeLabel = showOriginal ? 'Original' : 'Redacted';
    const activeSource = showOriginal ? original : redacted;
    const activeUrl = showOriginal ? originalUrl : redactedUrl;
    const omittedLabel = showOriginal
      ? 'Original media omitted.'
      : 'Redacted media omitted. Enable "Include redacted media" to view.';
    const missingLabel = showOriginal ? 'No image available.' : 'No redacted image.';

    return (
      <View key={`image-${index}`} style={styles.mediaBlock}>
        <Text style={[styles.sectionTitle, { color: muted }]}>Image {index + 1}</Text>
        <View style={styles.mediaToggleRow}>
          {(['original', 'redacted'] as const).map((mode) => {
            const isActive = activeMode === mode;
            return (
              <TouchableOpacity
                key={mode}
                style={[
                  styles.mediaToggleButton,
                  {
                    borderColor: border,
                    backgroundColor: isActive ? brandBlue : background,
                  },
                ]}
                onPress={() => {
                  hapticLight();
                  setImageViewModes((current) => ({ ...current, [index]: mode }));
                }}
              >
                <Text
                  style={{
                    color: isActive ? '#FFFFFF' : text,
                    fontSize: 12,
                    fontWeight: '600',
                  }}
                >
                  {mode === 'original' ? 'Original' : 'Redacted'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={styles.mediaRow}>
          <View style={[styles.mediaCard, { backgroundColor: inputBackground, borderColor: border }]}>
            <Text style={[styles.mediaLabel, { color: muted }]}>{activeLabel}</Text>
            {activeSource.omitted ? (
              <Text style={[styles.mediaHint, { color: muted }]}>{omittedLabel}</Text>
            ) : activeUrl ? (
              <Pressable
                onPress={() => setZoomedImage({ uri: activeUrl, label: activeLabel })}
                accessibilityRole="button"
                accessibilityLabel={`Open ${activeLabel.toLowerCase()} image preview`}
              >
                <Image source={{ uri: activeUrl }} style={styles.previewImage} />
              </Pressable>
            ) : (
              <Text style={[styles.mediaHint, { color: muted }]}>{missingLabel}</Text>
            )}
          </View>
        </View>
      </View>
    );
  };

  const renderPdfPart = (
    part: ContentPart | null,
    draftPdf: PromptPdfInput | null,
    index: number
  ) => {
    let originalValue =
      (part as any)?.pdf_url ??
      (part as any)?.pdfUrl ??
      (part as any)?.url ??
      (part as any)?.pdf ??
      null;
    const redactedValue =
      (part as any)?.redacted_pdf_url ??
      (part as any)?.redactedPdfUrl ??
      (part as any)?.redacted ??
      null;

    if (!originalValue && draftPdf) {
      originalValue = draftPdf;
    }

    const original = extractPdfSource(originalValue);
    const redacted = extractPdfSource(redactedValue);

    const renderPdfCard = (label: string, source: typeof original) => {
      const pdfUrl = source.url ? cacheBustMediaUrl(source.url, previewNonce) : null;
      const isRedacted = label.toLowerCase().includes('redacted');
      const omittedLabel = isRedacted
        ? 'Redacted media omitted. Enable "Include redacted media" to view.'
        : 'Original media omitted.';
      const missingLabel = isRedacted ? 'No redacted PDF.' : 'No PDF available.';
      return (
        <View style={[styles.mediaCard, { backgroundColor: inputBackground, borderColor: border }]}>
          <Text style={[styles.mediaLabel, { color: muted }]}>{label}</Text>
          {source.omitted ? (
            <Text style={[styles.mediaHint, { color: muted }]}>{omittedLabel}</Text>
          ) : pdfUrl ? (
            <View style={styles.pdfActions}>
              <Text style={[styles.mediaHint, { color: muted }]}>Tap to open the PDF.</Text>
              <Button
                title="Open"
                variant="outline"
                size="sm"
                onPress={() => handleOpenUrl(pdfUrl)}
              />
            </View>
          ) : source.base64 ? (
            <Text style={[styles.mediaHint, { color: muted }]}
            >
              Inline PDF preview is not available on mobile.
            </Text>
          ) : (
            <Text style={[styles.mediaHint, { color: muted }]}>{missingLabel}</Text>
          )}
        </View>
      );
    };

    return (
      <View key={`pdf-${index}`} style={styles.mediaBlock}>
        <Text style={[styles.sectionTitle, { color: muted }]}>PDF {index + 1}</Text>
        <View style={styles.mediaRow}>
          {renderPdfCard('Original', original)}
          {renderPdfCard('Redacted', redacted)}
        </View>
      </View>
    );
  };

  return (
    <>
      <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
        <Pressable
          style={styles.overlay}
          onPress={() => {
            hapticLight();
            onClose();
          }}
        >
          <Pressable
            style={[styles.modal, { backgroundColor: background, borderColor: border }]}
            onPress={(event) => event.stopPropagation()}
          >
          <View style={[styles.header, { borderBottomColor: border }]}>
            <View style={styles.headerTitleWrap}>
              <Text style={[styles.title, { color: text }]}>PII Preview</Text>
              {isPreviewing ? (
                <View style={styles.headerStatus}>
                  <ActivityIndicator size="small" color={brandBlue} />
                  <Text style={[styles.statusText, { color: muted }]}>Previewing...</Text>
                </View>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                onClose();
              }}
              accessibilityLabel="Close PII preview"
            >
              <XIcon size={20} color={muted} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {errorMessage ? (
              <View style={[styles.alertBox, { borderColor: destructive }]}
              >
                <Text style={[styles.alertText, { color: destructive }]}>{errorMessage}</Text>
              </View>
            ) : null}

            {!preview && !isPreviewing ? (
              <Text style={[styles.statusText, { color: muted }]}
              >
                Preview not available yet.
              </Text>
            ) : null}

            {hasPiiParameters ? (
              <View style={[styles.section, { borderColor: border, backgroundColor: card }]}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionTitle, { color: muted }]}>PII parameters</Text>
                  <Button
                    title={showPiiParameters ? 'Hide' : 'Show'}
                    size="sm"
                    variant="outline"
                    onPress={() => setShowPiiParameters((current) => !current)}
                  />
                </View>
                {showPiiParameters ? (
                  <View style={styles.tableWrap}>
                    <View style={styles.tableHeaderRow}>
                      <Text style={[styles.tableHeader, { color: muted }]}>Placeholder</Text>
                      <Button
                        title={revealOriginals ? 'Hide originals' : 'Reveal originals'}
                        size="sm"
                        variant="ghost"
                        onPress={() => setRevealOriginals((current) => !current)}
                      />
                    </View>
                    {piiParametersEntries.map(([key, value]) => (
                      <View key={key} style={[styles.tableRow, { borderColor: border }]}
                      >
                        <Text style={[styles.tableCell, { color: text }]}>{key}</Text>
                        <Text style={[styles.tableCell, { color: muted }]}>
                          {revealOriginals ? value : '[hidden]'}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {draftReq || preview ? (
              <View style={[styles.section, { borderColor: border, backgroundColor: card }]}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionTitle, { color: muted }]}>Prompt</Text>
                  {hasPiiParameters ? (
                    <Button
                      title={revealOriginals ? 'Hide originals' : 'Reveal originals'}
                      size="sm"
                      variant="ghost"
                      onPress={() => setRevealOriginals((current) => !current)}
                    />
                  ) : null}
                </View>
                <Textarea
                  value={promptDisplayText}
                  onChangeText={handlePromptChange}
                  placeholder="Edit the prompt that will be sent"
                  minHeight={140}
                  editable={!revealOriginals}
                />
                {revealOriginals && hasPiiParameters ? (
                  <Text style={[styles.mediaHint, { color: muted }]}>
                    Editing is disabled while originals are visible.
                  </Text>
                ) : null}
                {hasMedia ? (
                  <>
                    {imageItems.map((item, index) =>
                      renderImagePart(item.part, item.draft, index)
                    )}
                    {pdfItems.map((item, index) => renderPdfPart(item.part, item.draft, index))}
                  </>
                ) : null}
              </View>
            ) : null}

            <View style={[styles.section, { borderColor: border, backgroundColor: card }]}
            >
              <TouchableOpacity
                onPress={() => setShowSettings((current) => !current)}
                style={styles.sectionHeaderRow}
              >
                <Text style={[styles.sectionTitle, { color: muted }]}>PII settings</Text>
                <View
                  style={{
                    transform: [{ rotate: showSettings ? '180deg' : '0deg' }],
                  }}
                >
                  <ChevronDownIcon size={18} color={muted} />
                </View>
              </TouchableOpacity>
              {showSettings ? (
                <View style={styles.settingsContent}>
                  {renderToggleRow(
                    'Enable PII redaction',
                    'Protects personal data before it reaches the model.',
                    !localSkipAll,
                    () => {
                      const nextSkipAll = !localSkipAll;
                      setLocalSkipAll(nextSkipAll);
                      setLocalRedactText(!nextSkipAll);
                      setLocalRedactImage(!nextSkipAll);
                      setLocalRedactPdf(!nextSkipAll);
                    }
                  )}

                  <View style={styles.settingGroup}>
                    <Text style={[styles.groupLabel, { color: muted }]}>Redact by type</Text>
                    {renderToggleRow(
                      'Text',
                      'Redact text content in the prompt.',
                      localRedactText,
                      () => setLocalRedactText((current) => !current),
                      localSkipAll
                    )}
                    {renderToggleRow(
                      'Images',
                      'Redact sensitive regions in images.',
                      localRedactImage,
                      () => setLocalRedactImage((current) => !current),
                      localSkipAll || !hasImages
                    )}
                    {renderToggleRow(
                      'PDFs',
                      'Redact sensitive content inside PDFs.',
                      localRedactPdf,
                      () => setLocalRedactPdf((current) => !current),
                      localSkipAll || !hasPdfs
                    )}
                  </View>

                  <View style={styles.settingGroup}>
                    <Text style={[styles.groupLabel, { color: muted }]}>Face blur</Text>
                    {renderToggleRow(
                      'Blur faces in images',
                      'Detect and blur faces before previewing.',
                      localFaceBlur,
                      () => setLocalFaceBlur((current) => !current),
                      localSkipAll || !hasImages
                    )}
                    <View style={styles.segmentedRow}>
                      {(['auto', 'opencv'] as const).map((method) => (
                        <TouchableOpacity
                          key={method}
                          style={[
                            styles.segmentedButton,
                            {
                              borderColor: border,
                              backgroundColor:
                                localFaceMethod === method ? brandBlue : background,
                            },
                          ]}
                          onPress={() => setLocalFaceMethod(method)}
                          disabled={localSkipAll || !hasImages}
                        >
                          <Text
                            style={{
                              color: localFaceMethod === method ? '#FFFFFF' : text,
                              fontSize: 12,
                              fontWeight: '600',
                            }}
                          >
                            {method === 'auto' ? 'Auto' : 'OpenCV'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    {__DEV__ ? (
                      <Text style={[styles.devHint, { color: muted }]}
                      >
                        Dev builds force OpenCV for deterministic results.
                      </Text>
                    ) : null}
                    {renderStepper(
                      'Detection strength',
                      localFaceDetectionStrength,
                      setLocalFaceDetectionStrength,
                      0.05,
                      0,
                      1
                    )}
                    {renderStepper(
                      'Blur strength',
                      localFaceBlurStrength,
                      setLocalFaceBlurStrength,
                      0.05,
                      0,
                      1
                    )}
                  </View>

                  <View style={styles.settingGroup}>
                    <Text style={[styles.groupLabel, { color: muted }]}>Strictness</Text>
                    {renderStepper(
                      'Score threshold',
                      localScoreThreshold,
                      setLocalScoreThreshold,
                      0.05,
                      0,
                      1
                    )}
                    <Text style={[styles.mediaHint, { color: muted }]}
                    >
                      Higher values redact more aggressively.
                    </Text>
                  </View>

                  <View style={styles.settingGroup}>
                    <Text style={[styles.groupLabel, { color: muted }]}>Preview media</Text>
                    {renderToggleRow(
                      'Include redacted media',
                      'Show redacted images and PDFs in the preview.',
                      localIncludeRedactedMedia,
                      () => setLocalIncludeRedactedMedia((current) => !current)
                    )}
                    {!localIncludeRedactedMedia ? (
                      <Text style={[styles.mediaHint, { color: muted }]}
                      >
                        Redacted media will be omitted from the preview.
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.settingGroup}>
                    <Text style={[styles.groupLabel, { color: muted }]}>PII entities</Text>
                    <View
                      style={[
                        styles.searchWrap,
                        { backgroundColor: inputBackground, borderColor: border },
                      ]}
                    >
                      <TextInput
                        value={searchQuery}
                        onChangeText={setSearchQuery}
                        placeholder="Search entities..."
                        placeholderTextColor={muted}
                        style={{ color: text, fontSize: 14 }}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </View>
                    {renderEntityCategory('Financial', entityCategories.financial)}
                    {renderEntityCategory('Personal IDs', entityCategories.personal)}
                    {renderEntityCategory('Medical & Gov', entityCategories.medical)}
                    {renderEntityCategory('Location & Time', entityCategories.locationTime)}
                    {renderEntityCategory('Other', entityCategories.other)}
                  </View>
                </View>
              ) : null}
            </View>
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: border }]}>
            <Button
              title="Cancel"
              variant="secondary"
              onPress={onClose}
              disabled={isApproving || isSending}
              style={styles.footerButton}
            />
            <Button
              title="Don't show again"
              variant="ghost"
              onPress={() => {
                hapticLight();
                onDontShowAgain();
              }}
              disabled={isPreviewing || isApproving || isSending}
              style={styles.footerButton}
            />
            <Button
              title={isPreviewing ? 'Previewing...' : 'Re-preview'}
              variant="outline"
              onPress={handleRepreview}
              disabled={!draftReq || isPreviewing || isApproving || isSending}
              style={styles.footerButton}
            />
            <Button
              title={isApproving || isSending ? 'Sending...' : 'Approve & Send'}
              onPress={() => {
                const hydratedResult = hydrateContentWithPii(
                  editableCleanPrompt,
                  cachedPiiParameters
                );
                onApproveAndSend({
                  redactedPrompt: editableCleanPrompt,
                  hydratedPrompt: hydratedResult.text,
                  piiParameters: cachedPiiParameters,
                });
              }}
              disabled={
                !preview ||
                !draftReq ||
                promptNeedsRepreview ||
                isPreviewing ||
                isApproving ||
                isSending
              }
              style={styles.footerButton}
            />
          </View>
          </Pressable>
        </Pressable>
      </Modal>
      <Modal
        visible={Boolean(zoomedImage) && visible}
        transparent
        animationType="fade"
        onRequestClose={() => setZoomedImage(null)}
      >
        <Pressable style={styles.zoomOverlay} onPress={() => setZoomedImage(null)}>
          <Pressable
            style={[styles.zoomCard, { backgroundColor: background, borderColor: border }]}
            onPress={(event) => event.stopPropagation()}
          >
            <View style={[styles.zoomHeader, { borderBottomColor: border }]}>
              <Text style={[styles.zoomTitle, { color: text }]}>{zoomedImage?.label}</Text>
              <TouchableOpacity
                onPress={() => setZoomedImage(null)}
                accessibilityLabel="Close image preview"
              >
                <XIcon size={20} color={muted} />
              </TouchableOpacity>
            </View>
            {zoomedImage?.uri ? (
              <Image
                source={{ uri: zoomedImage.uri }}
                style={styles.zoomImage}
                resizeMode="contain"
              />
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.58)',
    justifyContent: 'flex-end',
  },
  modal: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    maxHeight: '92%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  headerStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusText: {
    fontSize: 12,
  },
  body: {
    padding: 14,
    gap: 16,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
  },
  footerButton: {
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 110,
  },
  alertBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  alertText: {
    fontSize: 13,
    lineHeight: 18,
  },
  section: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 14,
    gap: 12,
  },
  sectionTitle: {
    fontSize: 12,
    textTransform: 'uppercase',
    fontWeight: '600',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tableWrap: {
    gap: 8,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tableHeader: {
    fontSize: 12,
    fontWeight: '600',
  },
  tableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  tableCell: {
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    maxWidth: '48%',
  },
  mediaBlock: {
    gap: 12,
  },
  mediaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  mediaToggleRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 4,
  },
  mediaToggleButton: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  mediaCard: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1,
    minWidth: 160,
    padding: 12,
    gap: 8,
  },
  mediaLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  mediaHint: {
    fontSize: 12,
    lineHeight: 16,
  },
  previewImage: {
    width: '100%',
    height: 140,
    borderRadius: 10,
  },
  zoomOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  zoomCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  zoomHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  zoomTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  zoomImage: {
    width: '100%',
    height: 320,
  },
  pdfActions: {
    gap: 8,
  },
  settingsContent: {
    gap: 16,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7.2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleTextWrap: {
    flex: 1,
    gap: 4,
  },
  toggleLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  toggleDescription: {
    fontSize: 12,
  },
  settingGroup: {
    gap: 12,
  },
  groupLabel: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  segmentedRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentedButton: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  devHint: {
    fontSize: 11,
  },
  stepperRow: {
    gap: 8,
  },
  stepperLabelWrap: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  stepperValue: {
    fontSize: 12,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepperButton: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperButtonText: {
    fontSize: 16,
    fontWeight: '600',
  },
  stepperTrack: {
    flex: 1,
    height: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  stepperFill: {
    height: '100%',
  },
  entityCategory: {
    gap: 8,
  },
  entityHeader: {
    fontSize: 12,
    fontWeight: '600',
  },
  entityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 6,
  },
  entityLabel: {
    fontSize: 14,
  },
  searchWrap: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
