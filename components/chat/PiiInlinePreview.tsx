import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { ModelSelector } from '@/components/chat/ModelSelector';
import { Gpt54ThinkingSelector } from '@/components/chat/Gpt54ThinkingSelector';
import { Textarea } from '@/components/ui/Textarea';
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  FileIcon,
  XIcon,
} from '@/components/icons';
import {
  DEFAULT_PII_ENTITIES,
  entityCategories,
  entityLabels,
  type PiiEntity,
  type PiiSettings,
} from '@/constants/pii';
import { type ModelId } from '@/constants/models';
import {
  getGpt54ReasoningEffort,
  normalizeModelAndReasoningSelection,
  type Gpt54ReasoningEffort,
} from '@/lib/ai/reasoning';
import { useThemeColor } from '@/hooks/useThemeColor';
import type {
  ContentPart,
  PiiPreviewKnobs,
  PiiPreviewResponse,
  PromptCsvInput,
  PromptImageInput,
  PromptPdfInput,
  PromptRequestBase,
} from '@/lib/pii/types';
import type { Attachment } from '@/utils/attachments';
import { buildCsvPreviewRows } from '@/utils/csv';
import { hapticLight } from '@/utils/haptics';
import { hydrateContentWithPii, summarizePiiPlaceholders } from '@/utils/piiSegments';
import {
  cacheBustPiiMediaUrl,
  extractPiiPreviewCsvSource,
  extractPiiPreviewImageUrl,
  extractPiiPreviewPdfSource,
  getPiiPreviewCleanPrompt,
  getPiiPreviewContentParts,
  getPiiPreviewParameters,
  getPiiPreviewText,
  isPiiPreviewCsvPart,
  isPiiPreviewImagePart,
  isPiiPreviewPdfPart,
} from '@/utils/piiPreview';

const CSV_PREVIEW_MAX_ROWS = 10;
const CSV_PREVIEW_MAX_COLUMNS = 5;

export interface PiiInlinePreviewProps {
  preview: PiiPreviewResponse | null;
  draftReq: PromptRequestBase | null;
  draftText: string;
  attachments: Attachment[];
  selectedModel: ModelId;
  disabledModels?: ModelId[];
  isPreviewing: boolean;
  isSending: boolean;
  errorMessage?: string | null;
  onClose: (draftText: string) => void;
  onRepreview: (args: {
    nextDraftText: string;
    nextSettings: PiiSettings;
    nextKnobs: PiiPreviewKnobs;
    nextModelId: ModelId;
    nextReasoningEffort: Gpt54ReasoningEffort;
  }) => void;
  onSend: () => void;
}

interface IndexedAttachment {
  attachment: Attachment;
  index: number;
}

interface ImagePreviewItem {
  part: ContentPart | null;
  attachment: Attachment | null;
  attachmentIndex?: number;
  draft: PromptImageInput | null;
}

interface PdfPreviewItem {
  part: ContentPart | null;
  attachment: Attachment | null;
  attachmentIndex?: number;
  draft: PromptPdfInput | null;
}

interface CsvPreviewItem {
  part: ContentPart | null;
  attachment: Attachment | null;
  attachmentIndex?: number;
  draft: PromptCsvInput | null;
}

type MediaItem =
  | { kind: 'image'; ordinal: number; item: ImagePreviewItem }
  | { kind: 'pdf'; ordinal: number; item: PdfPreviewItem }
  | { kind: 'csv'; ordinal: number; item: CsvPreviewItem };

function arraysEqual<T>(left: T[], right: T[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function toggleInArray<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter((entry) => entry !== item) : [...items, item];
}

function ToggleRow({
  label,
  description,
  checked,
  disabled = false,
  onPress,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const brandBlue = useThemeColor({}, 'brandBlue');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const muted = useThemeColor({}, 'mutedForeground');
  const text = useThemeColor({}, 'text');

  return (
    <TouchableOpacity
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      activeOpacity={0.85}
      style={[
        styles.toggleRow,
        {
          backgroundColor: card,
          borderColor: border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.toggleCheckbox,
          {
            backgroundColor: checked ? brandBlue : 'rgba(255,255,255,0.16)',
          },
        ]}
      >
        {checked ? <CheckIcon size={12} color="#FFFFFF" /> : null}
      </View>
      <View style={styles.toggleCopy}>
        <Text style={[styles.toggleLabel, { color: text }]}>{label}</Text>
        {description ? (
          <Text style={[styles.toggleDescription, { color: muted }]}>{description}</Text>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

function StepperControl({
  label,
  value,
  step = 0.05,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  disabled?: boolean;
  onChange: (nextValue: number) => void;
}) {
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const muted = useThemeColor({}, 'mutedForeground');

  return (
    <View
      style={[
        styles.stepperCard,
        {
          backgroundColor: card,
          borderColor: border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <View style={styles.stepperHeader}>
        <Text style={[styles.stepperLabel, { color: text }]}>{label}</Text>
        <Text style={[styles.stepperValue, { color: muted }]}>{value.toFixed(2)}</Text>
      </View>
      <View style={styles.stepperButtons}>
        <TouchableOpacity
          onPress={disabled ? undefined : () => onChange(clamp(value - step))}
          disabled={disabled}
          style={[styles.stepperButton, { borderColor: border }]}
        >
          <Text style={[styles.stepperButtonText, { color: text }]}>-</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={disabled ? undefined : () => onChange(clamp(value + step))}
          disabled={disabled}
          style={[styles.stepperButton, { borderColor: border }]}
        >
          <Text style={[styles.stepperButtonText, { color: text }]}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function MethodChip({
  label,
  active,
  disabled = false,
  onPress,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const brandBlue = useThemeColor({}, 'brandBlue');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');

  return (
    <TouchableOpacity
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={[
        styles.methodChip,
        {
          backgroundColor: active ? brandBlue : 'transparent',
          borderColor: active ? brandBlue : border,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <Text style={[styles.methodChipText, { color: active ? '#FFFFFF' : text }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function PiiInlinePreview({
  preview,
  draftReq,
  draftText,
  attachments,
  selectedModel,
  disabledModels,
  isPreviewing,
  isSending,
  errorMessage,
  onClose,
  onRepreview,
  onSend,
}: PiiInlinePreviewProps) {
  const glass = useThemeColor({}, 'glass');
  const glassStrong = useThemeColor({}, 'glassStrong');
  const glassBorder = useThemeColor({}, 'glassBorder');
  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const brandBlueStrong = useThemeColor({}, 'brandBlueStrong');
  const brandBlueMuted = useThemeColor({}, 'brandBlueMuted');
  const destructive = useThemeColor({}, 'destructive');
  const muted = useThemeColor({}, 'mutedForeground');
  const surfaceSecondary = useThemeColor({}, 'surfaceSecondary');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const textTertiary = useThemeColor({}, 'textTertiary');

  const piiParameters = useMemo(() => getPiiPreviewParameters(preview), [preview]);
  const previewParts = useMemo(() => getPiiPreviewContentParts(preview), [preview]);
  const draftImageInputs = useMemo(
    () => (((draftReq as any)?.images ?? []) as PromptImageInput[]),
    [draftReq]
  );
  const draftPdfInputs = useMemo(
    () => (((draftReq as any)?.pdfs ?? []) as PromptPdfInput[]),
    [draftReq]
  );
  const draftCsvInputs = useMemo(
    () => (((draftReq as any)?.csvs ?? []) as PromptCsvInput[]),
    [draftReq]
  );
  const indexedAttachments = useMemo<IndexedAttachment[]>(
    () => attachments.map((attachment, index) => ({ attachment, index })),
    [attachments]
  );
  const imageAttachments = useMemo(
    () => indexedAttachments.filter((item) => item.attachment.type === 'image'),
    [indexedAttachments]
  );
  const pdfAttachments = useMemo(
    () => indexedAttachments.filter((item) => item.attachment.type === 'pdf'),
    [indexedAttachments]
  );
  const csvAttachments = useMemo(
    () => indexedAttachments.filter((item) => item.attachment.type === 'csv'),
    [indexedAttachments]
  );
  const imageParts = useMemo(
    () => previewParts.filter((part) => isPiiPreviewImagePart(part)),
    [previewParts]
  );
  const pdfParts = useMemo(
    () => previewParts.filter((part) => isPiiPreviewPdfPart(part)),
    [previewParts]
  );
  const csvParts = useMemo(
    () => previewParts.filter((part) => isPiiPreviewCsvPart(part)),
    [previewParts]
  );
  const imageItems = useMemo<ImagePreviewItem[]>(
    () =>
      Array.from(
        {
          length: Math.max(imageParts.length, imageAttachments.length, draftImageInputs.length),
        },
        (_, index) => ({
          part: imageParts[index] ?? null,
          attachment: imageAttachments[index]?.attachment ?? null,
          attachmentIndex: imageAttachments[index]?.index,
          draft: draftImageInputs[index] ?? null,
        })
      ),
    [draftImageInputs, imageAttachments, imageParts]
  );
  const pdfItems = useMemo<PdfPreviewItem[]>(
    () =>
      Array.from(
        {
          length: Math.max(pdfParts.length, pdfAttachments.length, draftPdfInputs.length),
        },
        (_, index) => ({
          part: pdfParts[index] ?? null,
          attachment: pdfAttachments[index]?.attachment ?? null,
          attachmentIndex: pdfAttachments[index]?.index,
          draft: draftPdfInputs[index] ?? null,
        })
      ),
    [draftPdfInputs, pdfAttachments, pdfParts]
  );
  const csvItems = useMemo<CsvPreviewItem[]>(
    () =>
      Array.from(
        {
          length: Math.max(csvParts.length, csvAttachments.length, draftCsvInputs.length),
        },
        (_, index) => ({
          part: csvParts[index] ?? null,
          attachment: csvAttachments[index]?.attachment ?? null,
          attachmentIndex: csvAttachments[index]?.index,
          draft: draftCsvInputs[index] ?? null,
        })
      ),
    [csvAttachments, csvParts, draftCsvInputs]
  );
  const mediaItems = useMemo<MediaItem[]>(() => {
    const ordered: MediaItem[] = [];
    let imageCursor = 0;
    let pdfCursor = 0;
    let csvCursor = 0;

    indexedAttachments.forEach(({ attachment }) => {
      if (attachment.type === 'image' && imageItems[imageCursor]) {
        ordered.push({ kind: 'image', ordinal: imageCursor, item: imageItems[imageCursor] });
        imageCursor += 1;
        return;
      }
      if (attachment.type === 'pdf' && pdfItems[pdfCursor]) {
        ordered.push({ kind: 'pdf', ordinal: pdfCursor, item: pdfItems[pdfCursor] });
        pdfCursor += 1;
        return;
      }
      if (attachment.type === 'csv' && csvItems[csvCursor]) {
        ordered.push({ kind: 'csv', ordinal: csvCursor, item: csvItems[csvCursor] });
        csvCursor += 1;
      }
    });

    for (; imageCursor < imageItems.length; imageCursor += 1) {
      ordered.push({ kind: 'image', ordinal: imageCursor, item: imageItems[imageCursor] });
    }
    for (; pdfCursor < pdfItems.length; pdfCursor += 1) {
      ordered.push({ kind: 'pdf', ordinal: pdfCursor, item: pdfItems[pdfCursor] });
    }
    for (; csvCursor < csvItems.length; csvCursor += 1) {
      ordered.push({ kind: 'csv', ordinal: csvCursor, item: csvItems[csvCursor] });
    }

    return ordered;
  }, [csvItems, imageItems, indexedAttachments, pdfItems]);

  const rawDraftText = draftText ?? draftReq?.message.content ?? '';
  const transportDraftText = draftReq?.message.content ?? '';
  const previewCleanPrompt = getPiiPreviewCleanPrompt(preview);
  const draftSelection = useMemo(
    () =>
      normalizeModelAndReasoningSelection({
        modelId: draftReq?.modelId ?? selectedModel,
        reasoning: draftReq?.reasoning ?? preview?.preview?.reasoning,
      }),
    [draftReq?.modelId, draftReq?.reasoning, preview?.preview?.reasoning, selectedModel]
  );
  const draftModelId = draftSelection.modelId;
  const draftReasoningEffort = getGpt54ReasoningEffort(
    draftSelection.modelId,
    draftSelection.reasoning
  );
  const previewSnapshotText =
    rawDraftText.trim().length === 0 &&
    transportDraftText.trim().length > 0 &&
    previewCleanPrompt.trim() === transportDraftText.trim()
      ? rawDraftText
      : previewCleanPrompt || getPiiPreviewText(preview, draftReq);
  const draftSkipMap =
    draftReq?.skipPiiRedaction &&
    typeof draftReq.skipPiiRedaction === 'object' &&
    !Array.isArray(draftReq.skipPiiRedaction)
      ? draftReq.skipPiiRedaction
      : null;
  const draftSkipAll = draftReq?.noPiiRedaction === true || draftReq?.skipPiiRedaction === true;
  const draftEntities = Array.isArray(draftReq?.piiEntities)
    ? (draftReq.piiEntities as PiiEntity[])
    : DEFAULT_PII_ENTITIES;
  const draftIncludeRedactedMedia =
    typeof draftReq?.piiConfig?.preview?.includeRedactedMedia === 'boolean'
      ? Boolean(draftReq.piiConfig.preview.includeRedactedMedia)
      : true;
  const draftRedactText = draftSkipAll ? false : !(draftSkipMap?.text ?? false);
  const draftRedactImage = draftSkipAll ? false : !(draftSkipMap?.image ?? false);
  const draftRedactPdf = draftSkipAll ? false : !(draftSkipMap?.pdf ?? false);
  const draftRedactCsv = draftSkipAll ? false : !(draftSkipMap?.csv ?? false);
  const draftFaceBlur =
    typeof draftReq?.piiConfig?.image?.faces?.blur === 'boolean'
      ? Boolean(draftReq.piiConfig.image.faces.blur)
      : true;
  const draftFaceMethod =
    draftReq?.piiConfig?.image?.faces?.method === 'opencv' ? 'opencv' : 'auto';
  const draftFaceDetectionStrength =
    typeof draftReq?.piiConfig?.image?.faces?.detectionStrength === 'number'
      ? clamp(draftReq.piiConfig.image.faces.detectionStrength)
      : 0.85;
  const draftFaceBlurStrength =
    typeof draftReq?.piiConfig?.image?.faces?.blurStrength === 'number'
      ? clamp(draftReq.piiConfig.image.faces.blurStrength)
      : 0.9;
  const draftScoreThreshold =
    typeof draftReq?.piiConfig?.analysis?.scoreThreshold === 'number'
      ? clamp(draftReq.piiConfig.analysis.scoreThreshold)
      : typeof draftReq?.piiConfig?.image?.scoreThreshold === 'number'
      ? clamp(draftReq.piiConfig.image.scoreThreshold)
      : typeof draftReq?.piiConfig?.pdf?.scoreThreshold === 'number'
      ? clamp(draftReq.piiConfig.pdf.scoreThreshold)
      : typeof draftReq?.piiConfig?.csv?.scoreThreshold === 'number'
      ? clamp(draftReq.piiConfig.csv.scoreThreshold)
      : 0.5;
  const previewIdentity = `${draftReq?.message.id ?? 'none'}:${preview?.draftId ?? preview?.draftDigest ?? 'none'}`;
  const hasMedia = mediaItems.length > 0;
  const previewNonce = preview?.draftDigest ?? preview?.draftId ?? '';
  const redactionCounts = useMemo(
    () => summarizePiiPlaceholders(Object.keys(piiParameters)),
    [piiParameters]
  );
  const imageCount = imageItems.length;
  const pdfCount = pdfItems.length;
  const csvCount = csvItems.length;

  const [editorValue, setEditorValue] = useState(previewSnapshotText);
  const [previewVisible, setPreviewVisible] = useState(Boolean(preview));
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [entitySearch, setEntitySearch] = useState('');
  const [localSkipAll, setLocalSkipAll] = useState(draftSkipAll);
  const [localEntities, setLocalEntities] = useState<PiiEntity[]>(draftEntities);
  const [localIncludeRedactedMedia, setLocalIncludeRedactedMedia] = useState(
    draftIncludeRedactedMedia
  );
  const [localRedactText, setLocalRedactText] = useState(draftRedactText);
  const [localRedactImage, setLocalRedactImage] = useState(draftRedactImage);
  const [localRedactPdf, setLocalRedactPdf] = useState(draftRedactPdf);
  const [localRedactCsv, setLocalRedactCsv] = useState(draftRedactCsv);
  const [localFaceBlur, setLocalFaceBlur] = useState(draftFaceBlur);
  const [localFaceMethod, setLocalFaceMethod] = useState<'auto' | 'opencv'>(draftFaceMethod);
  const [localFaceDetectionStrength, setLocalFaceDetectionStrength] = useState(
    draftFaceDetectionStrength
  );
  const [localFaceBlurStrength, setLocalFaceBlurStrength] = useState(draftFaceBlurStrength);
  const [localModelId, setLocalModelId] = useState<ModelId>(draftModelId);
  const [localReasoningEffort, setLocalReasoningEffort] = useState<Gpt54ReasoningEffort>(
    draftReasoningEffort
  );

  useEffect(() => {
    setEditorValue(previewSnapshotText);
    setPreviewVisible(Boolean(preview));
    setAdvancedOpen(false);
    setEntitySearch('');
    setLocalSkipAll(draftSkipAll);
    setLocalEntities(draftEntities);
    setLocalIncludeRedactedMedia(draftIncludeRedactedMedia);
    setLocalRedactText(draftRedactText);
    setLocalRedactImage(draftRedactImage);
    setLocalRedactPdf(draftRedactPdf);
    setLocalRedactCsv(draftRedactCsv);
    setLocalFaceBlur(draftFaceBlur);
    setLocalFaceMethod(draftFaceMethod);
    setLocalFaceDetectionStrength(draftFaceDetectionStrength);
    setLocalFaceBlurStrength(draftFaceBlurStrength);
    setLocalModelId(draftModelId);
    setLocalReasoningEffort(draftReasoningEffort);
  }, [
    draftModelId,
    draftReasoningEffort,
    draftEntities,
    draftFaceBlur,
    draftFaceBlurStrength,
    draftFaceDetectionStrength,
    draftFaceMethod,
    draftIncludeRedactedMedia,
    draftRedactCsv,
    draftRedactImage,
    draftRedactPdf,
    draftRedactText,
    draftSkipAll,
    preview,
    previewIdentity,
    previewSnapshotText,
  ]);

  const restoreVisiblePii = (value: string) => hydrateContentWithPii(value, piiParameters).text;
  const currentEditorValue = editorValue;
  const promptNeedsRepreview = Boolean(preview) && currentEditorValue !== previewSnapshotText;
  const configNeedsRepreview =
    localModelId !== draftModelId ||
    localReasoningEffort !== draftReasoningEffort ||
    localSkipAll !== draftSkipAll ||
    localIncludeRedactedMedia !== draftIncludeRedactedMedia ||
    localRedactText !== draftRedactText ||
    localRedactImage !== draftRedactImage ||
    localRedactPdf !== draftRedactPdf ||
    localRedactCsv !== draftRedactCsv ||
    localFaceBlur !== draftFaceBlur ||
    localFaceMethod !== draftFaceMethod ||
    Math.abs(localFaceDetectionStrength - draftFaceDetectionStrength) > 0.001 ||
    Math.abs(localFaceBlurStrength - draftFaceBlurStrength) > 0.001 ||
    !arraysEqual(localEntities, draftEntities);
  const needsFreshPreview =
    promptNeedsRepreview || configNeedsRepreview || (!preview && !isPreviewing);
  const showingPreview = Boolean(preview) && previewVisible && !needsFreshPreview;
  const previewStatusText = promptNeedsRepreview
    ? 'Preview is stale. Refresh it to review the latest draft.'
    : configNeedsRepreview
    ? 'Preview is stale. Refresh it to apply your latest controls.'
    : showingPreview
    ? 'Review the redacted draft. Pryv processes originals remotely and detection may miss personal data.'
    : preview
    ? 'Preview hidden. Original attachments are restored below.'
    : 'Show Preview to review the redacted draft before sending.';
  const primaryButtonLabel = !preview && isPreviewing
    ? 'Generating preview...'
    : !preview
    ? 'Show Preview'
    : promptNeedsRepreview
    ? 'Show Preview to send'
    : configNeedsRepreview
    ? 'Refresh Preview to send'
    : isSending
    ? 'Approving...'
    : 'Approve & Send';

  const queuePreviewRefresh = () => {
    setPreviewVisible(false);
  };

  const buildNextSettings = (): PiiSettings => ({
    skipAll: localSkipAll,
    entities: localEntities,
  });

  const buildNextKnobs = (): PiiPreviewKnobs => ({
    includeRedactedMedia: localIncludeRedactedMedia,
    redactText: localRedactText,
    redactImage: localRedactImage,
    redactPdf: localRedactPdf,
    redactCsv: localRedactCsv,
    scoreThreshold: draftScoreThreshold,
    faceBlur: localFaceBlur,
    faceMethod: localFaceMethod,
    faceDetectionStrength: localFaceDetectionStrength,
    faceBlurStrength: localFaceBlurStrength,
  });

  const handleRepreview = () => {
    if (!draftReq || isPreviewing || isSending) {
      return;
    }
    hapticLight();
    onRepreview({
      nextDraftText: restoreVisiblePii(currentEditorValue),
      nextSettings: buildNextSettings(),
      nextKnobs: buildNextKnobs(),
      nextModelId: localModelId,
      nextReasoningEffort: localReasoningEffort,
    });
  };

  const handleSend = () => {
    if (!preview || !draftReq || needsFreshPreview || isPreviewing || isSending) {
      return;
    }
    hapticLight();
    onSend();
  };

  const handleTextChange = (nextText: string) => {
    setPreviewVisible(false);
    setEditorValue(restoreVisiblePii(nextText));
  };

  const renderImageItem = (item: ImagePreviewItem, index: number) => {
    const previewSource =
      (item.part as any)?.image_url ??
      (item.part as any)?.imageUrl ??
      (item.part as any)?.url ??
      (item.part as any)?.image ??
      null;
    let explicitOriginalSource =
      (item.part as any)?.original_image_url ??
      (item.part as any)?.originalImageUrl ??
      (item.part as any)?.image_url_original ??
      (item.part as any)?.original_url ??
      (item.part as any)?.original ??
      null;
    let redactedSource =
      (item.part as any)?.redacted_image_url ??
      (item.part as any)?.redactedImageUrl ??
      (item.part as any)?.image_url_redacted ??
      (item.part as any)?.redacted ??
      null;

    if (typeof previewSource === 'object' && previewSource) {
      const previewObject = previewSource as any;
      if (!redactedSource) {
        redactedSource =
          previewObject.redacted ?? previewObject.redacted_url ?? previewObject.redactedUrl ?? null;
      }
      if (!explicitOriginalSource) {
        explicitOriginalSource =
          previewObject.original ?? previewObject.original_url ?? previewObject.originalUrl ?? null;
      }
    }

    const originalSource =
      item.attachment?.dataUrl ??
      item.attachment?.uri ??
      item.draft?.url ??
      explicitOriginalSource ??
      (redactedSource ? previewSource : null) ??
      previewSource;
    const resolvedRedactedSource = redactedSource ?? previewSource ?? null;
    const original = extractPiiPreviewImageUrl(originalSource);
    const redacted = extractPiiPreviewImageUrl(resolvedRedactedSource);
    const activeSource = showingPreview && localRedactImage ? redacted : original;
    const activeUrl = activeSource.url
      ? cacheBustPiiMediaUrl(activeSource.url, previewNonce)
      : null;
    const label = showingPreview && localRedactImage ? 'Redacted' : 'Original';
    const infoText = activeSource.omitted
      ? label === 'Redacted'
        ? 'Redacted media is hidden. Enable media preview in Advanced to inspect it.'
        : 'Original media omitted.'
      : !activeUrl
      ? label === 'Redacted'
        ? 'Preview image unavailable.'
        : 'No image available.'
      : null;

    return (
      <View
        key={`image-${item.attachmentIndex ?? index}`}
        style={[
          styles.mediaCard,
          {
            backgroundColor: glass,
            borderColor: glassBorder,
          },
        ]}
      >
        <View style={styles.mediaHeader}>
          <Text style={[styles.mediaTitle, { color: text }]} numberOfLines={1}>
            Image {index + 1}
          </Text>
          <View
            style={[
              styles.mediaBadge,
              {
                backgroundColor: showingPreview && localRedactImage ? brandBlueStrong : glassStrong,
              },
            ]}
          >
            <Text style={styles.mediaBadgeText}>{label}</Text>
          </View>
        </View>

        {activeUrl ? (
          <View style={[styles.previewImageFrame, { backgroundColor: glassStrong }]}>
            <Image source={{ uri: activeUrl }} style={styles.previewImage} resizeMode="cover" />
          </View>
        ) : (
          <View
            testID="pii-preview-image-unavailable"
            style={[
              styles.mediaEmptyState,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
              },
            ]}
          >
            <Text style={[styles.mediaEmptyText, { color: muted }]}>{infoText}</Text>
          </View>
        )}
      </View>
    );
  };

  const renderPdfItem = (item: PdfPreviewItem, index: number) => {
    const originalValue =
      item.attachment?.dataUrl ??
      item.attachment?.uri ??
      (item.part as any)?.pdf_url ??
      (item.part as any)?.pdfUrl ??
      (item.part as any)?.url ??
      (item.part as any)?.pdf ??
      item.draft ??
      null;
    const redactedValue =
      (item.part as any)?.redacted_pdf_url ??
      (item.part as any)?.redactedPdfUrl ??
      (item.part as any)?.redacted ??
      item.part ??
      null;
    const activeSource = extractPiiPreviewPdfSource(
      showingPreview && localRedactPdf ? redactedValue : originalValue
    );
    const activeUrl = activeSource.url
      ? cacheBustPiiMediaUrl(activeSource.url, previewNonce)
      : null;
    const label = showingPreview && localRedactPdf ? 'Redacted' : 'Original';
    const pdfName =
      item.attachment?.name ??
      item.draft?.fileName ??
      activeSource.name ??
      `PDF ${index + 1}`;

    return (
      <View
        key={`pdf-${item.attachmentIndex ?? index}`}
        style={[
          styles.mediaCard,
          {
            backgroundColor: glass,
            borderColor: glassBorder,
          },
        ]}
      >
        <View style={styles.mediaHeader}>
          <Text style={[styles.mediaTitle, { color: text }]} numberOfLines={1}>
            {pdfName}
          </Text>
          <View
            style={[
              styles.mediaBadge,
              {
                backgroundColor: showingPreview && localRedactPdf ? brandBlueStrong : glassStrong,
              },
            ]}
          >
            <Text style={styles.mediaBadgeText}>{label}</Text>
          </View>
        </View>

        <View
          style={[
            styles.pdfBody,
            {
              backgroundColor: glassStrong,
              borderColor: glassBorder,
            },
          ]}
        >
          <FileIcon size={22} color={brandBlue} />
          <Text style={[styles.pdfLabel, { color: text }]} numberOfLines={2}>
            {pdfName}
          </Text>
          {activeSource.omitted ? (
            <Text style={[styles.pdfHint, { color: muted }]}>
              {label === 'Redacted'
                ? 'Redacted PDF is hidden. Enable media preview in Advanced to inspect it.'
                : 'Original PDF omitted.'}
            </Text>
          ) : activeUrl ? (
            <>
              <Text style={[styles.pdfHint, { color: muted }]}>
                Open the {label.toLowerCase()} PDF preview in a separate viewer.
              </Text>
              <TouchableOpacity
                onPress={async () => {
                  try {
                    hapticLight();
                    await Linking.openURL(activeUrl);
                  } catch {
                  }
                }}
                style={[styles.pdfOpenButton, { backgroundColor: brandBlueStrong }]}
              >
                <Text style={styles.pdfOpenButtonText}>Open</Text>
              </TouchableOpacity>
            </>
          ) : activeSource.base64 ? (
            <Text style={[styles.pdfHint, { color: muted }]}>
              Inline PDF preview is not available on mobile.
            </Text>
          ) : (
            <Text testID="pii-preview-pdf-unavailable" style={[styles.pdfHint, { color: muted }]}>
              {label === 'Redacted' ? 'Preview PDF unavailable.' : 'No PDF available.'}
            </Text>
          )}
        </View>
      </View>
    );
  };

  const renderCsvItem = (item: CsvPreviewItem, index: number) => {
    const previewSource =
      (item.part as any)?.csv ??
      (item.part as any)?.csvText ??
      (item.part as any)?.csv_text ??
      (item.part as any)?.text ??
      item.part ??
      null;
    let explicitOriginalSource =
      (item.part as any)?.original_csv ??
      (item.part as any)?.originalCsv ??
      (item.part as any)?.original_csv_text ??
      (item.part as any)?.originalText ??
      (item.part as any)?.original ??
      null;
    let redactedSource =
      (item.part as any)?.redacted_csv ??
      (item.part as any)?.redactedCsv ??
      (item.part as any)?.redacted_csv_text ??
      (item.part as any)?.redactedText ??
      (item.part as any)?.redacted ??
      null;

    if (typeof previewSource === 'object' && previewSource) {
      const previewObject = previewSource as any;
      if (!redactedSource) {
        redactedSource =
          previewObject.redacted ?? previewObject.redacted_csv ?? previewObject.redactedCsv ?? null;
      }
      if (!explicitOriginalSource) {
        explicitOriginalSource =
          previewObject.original ?? previewObject.original_csv ?? previewObject.originalCsv ?? null;
      }
    }

    const draftSource = item.draft
      ? {
          fileName: item.draft.fileName,
          text: item.draft.text,
          rowCount: item.draft.rowCount,
          columnCount: item.draft.columnCount,
          delimiter: item.draft.delimiter,
        }
      : null;
    const attachmentSource = item.attachment?.text
      ? {
          fileName: item.attachment.name,
          text: item.attachment.text,
          rowCount: item.attachment.rowCount,
          columnCount: item.attachment.columnCount,
          delimiter: item.attachment.delimiter,
        }
      : null;
    const originalValue =
      attachmentSource ??
      draftSource ??
      explicitOriginalSource ??
      (redactedSource ? previewSource : null) ??
      previewSource;
    const resolvedRedactedSource = redactedSource ?? previewSource ?? null;
    const activeSource = extractPiiPreviewCsvSource(
      showingPreview && localRedactCsv ? resolvedRedactedSource : originalValue
    );
    const label = showingPreview && localRedactCsv ? 'Redacted' : 'Original';
    const csvName =
      item.attachment?.name ??
      item.draft?.fileName ??
      activeSource.name ??
      `CSV ${index + 1}`;
    const delimiter =
      activeSource.delimiter ?? item.attachment?.delimiter ?? item.draft?.delimiter ?? ',';
    const rows = activeSource.text
      ? buildCsvPreviewRows(
          activeSource.text,
          delimiter,
          CSV_PREVIEW_MAX_ROWS,
          CSV_PREVIEW_MAX_COLUMNS
        )
      : [];
    // Set when the table is too long: only this many of its first rows go to the model.
    const sentRowCount = (item.part as any)?.sentRowCount ?? (item.part as any)?.sent_row_count;
    const headerRow = rows[0] ?? [];
    const bodyRows = rows.slice(1);
    const hasTable = headerRow.length > 0;

    return (
      <View
        key={`csv-${item.attachmentIndex ?? index}`}
        style={[
          styles.mediaCard,
          {
            backgroundColor: glass,
            borderColor: glassBorder,
          },
        ]}
      >
        <View style={styles.mediaHeader}>
          <Text style={[styles.mediaTitle, { color: text }]} numberOfLines={1}>
            {csvName}
          </Text>
          <View
            style={[
              styles.mediaBadge,
              {
                backgroundColor: showingPreview && localRedactCsv ? brandBlueStrong : glassStrong,
              },
            ]}
          >
            <Text style={styles.mediaBadgeText}>{label}</Text>
          </View>
        </View>

        {activeSource.omitted ? (
          <View
            style={[
              styles.mediaEmptyState,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
              },
            ]}
          >
            <Text style={[styles.mediaEmptyText, { color: muted }]}>
              {label === 'Redacted' ? 'Redacted CSV preview is hidden.' : 'Original CSV omitted.'}
            </Text>
          </View>
        ) : hasTable ? (
          <View
            testID="pii-preview-csv-redacted"
            style={[
              styles.csvCardBody,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
              },
            ]}
          >
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.csvTable}>
                <View
                  style={[
                    styles.csvHeaderRow,
                    {
                      backgroundColor: brandBlueMuted,
                      borderBottomColor: glassBorder,
                    },
                  ]}
                >
                  {headerRow.map((cell, cellIndex) => (
                    <View
                      key={`csv-header-${cellIndex}`}
                      style={[styles.csvHeaderCell, { borderRightColor: glassBorder }]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.csvHeaderText, { color: text }]}
                      >
                        {cell || `Column ${cellIndex + 1}`}
                      </Text>
                    </View>
                  ))}
                </View>
                {bodyRows.map((row, rowIndex) => (
                  <View
                    key={`csv-row-${rowIndex}`}
                    style={[
                      styles.csvRow,
                      {
                        backgroundColor: rowIndex % 2 === 0 ? 'rgba(255,255,255,0.18)' : 'transparent',
                        borderBottomColor: glassBorder,
                      },
                    ]}
                  >
                    {headerRow.map((_, cellIndex) => (
                      <View
                        key={`csv-cell-${rowIndex}-${cellIndex}`}
                        style={[styles.csvCell, { borderRightColor: glassBorder }]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.csvCellText, { color: textSecondary }]}
                        >
                          {row[cellIndex] ?? ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
            <Text style={[styles.csvFooterText, { color: textTertiary }]}>
              Showing up to {CSV_PREVIEW_MAX_ROWS} rows and {CSV_PREVIEW_MAX_COLUMNS} columns
            </Text>
            {typeof sentRowCount === 'number' ? (
              <Text style={[styles.csvFooterText, { color: destructive }]}>
                {`This table is too long. Only its first ${sentRowCount} rows are sent to the model.`}
              </Text>
            ) : null}
          </View>
        ) : (
          <View
            testID="pii-preview-csv-unavailable"
            style={[
              styles.mediaEmptyState,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
              },
            ]}
          >
            <Text style={[styles.mediaEmptyText, { color: muted }]}>
              {label === 'Redacted' ? 'Preview CSV unavailable.' : 'No CSV available.'}
            </Text>
          </View>
        )}
      </View>
    );
  };

  const filteredCategories = useMemo(() => {
    const query = entitySearch.trim().toLowerCase();
    const matches = (entity: PiiEntity) => {
      if (!query) return true;
      return (
        entity.toLowerCase().includes(query) ||
        entityLabels[entity].toLowerCase().includes(query)
      );
    };

    return [
      { title: 'Financial', entities: entityCategories.financial.filter(matches) },
      { title: 'Personal IDs', entities: entityCategories.personal.filter(matches) },
      { title: 'Medical & Gov', entities: entityCategories.medical.filter(matches) },
      { title: 'Location & Time', entities: entityCategories.locationTime.filter(matches) },
      { title: 'Other', entities: entityCategories.other.filter(matches) },
    ].filter((category) => category.entities.length > 0);
  }, [entitySearch]);

  const selectedModelValue = localModelId;
  const providerLabel = preview?.preview?.provider || null;
  const expiresInMinutes = preview?.expiresAt
    ? Math.max(0, Math.ceil((preview.expiresAt - Date.now()) / 60000))
    : null;

  const renderMediaItem = (item: MediaItem) => {
    if (item.kind === 'image') {
      return renderImageItem(item.item, item.ordinal);
    }
    if (item.kind === 'pdf') {
      return renderPdfItem(item.item, item.ordinal);
    }
    return renderCsvItem(item.item, item.ordinal);
  };

  return (
    <View style={styles.container} testID="pii-inline-preview">
      <View style={styles.topRow}>
        <TouchableOpacity
          onPress={() => {
            hapticLight();
            onClose(restoreVisiblePii(currentEditorValue));
          }}
          disabled={isSending}
          testID="pii-preview-close-button"
          style={[
            styles.backButton,
            {
              backgroundColor: glassStrong,
              borderColor: glassBorder,
              opacity: isSending ? 0.5 : 1,
            },
          ]}
        >
          <XIcon size={15} color={text} />
          <Text style={[styles.backButtonText, { color: text }]}>Back</Text>
        </TouchableOpacity>
        <View style={styles.modelControlsWrap}>
          <ModelSelector
            selectedModel={selectedModelValue}
            disabled={isPreviewing || isSending}
            disabledModels={disabledModels}
            onSelectModel={(modelId) => {
              hapticLight();
              setLocalModelId(modelId);
              queuePreviewRefresh();
            }}
          />
          <Gpt54ThinkingSelector
            selectedModel={localModelId}
            selectedEffort={localReasoningEffort}
            onSelectEffort={(effort) => {
              hapticLight();
              setLocalReasoningEffort(effort);
              queuePreviewRefresh();
            }}
            disabled={isPreviewing || isSending}
          />
        </View>
      </View>

      <View
        style={[
          styles.previewBody,
          {
            backgroundColor: glass,
            borderColor: glassBorder,
          },
        ]}
      >
        {(isPreviewing || errorMessage) && (
          <View style={styles.statusWrap}>
            {isPreviewing ? (
              <View style={styles.statusRow}>
                <ActivityIndicator size="small" color={brandBlue} />
                <Text style={[styles.statusText, { color: textSecondary }]}>
                  {preview ? 'Refreshing redacted preview...' : 'Building redacted preview...'}
                </Text>
              </View>
            ) : null}
            {errorMessage ? (
              <Text style={[styles.errorText, { color: destructive }]}>{errorMessage}</Text>
            ) : null}
          </View>
        )}

        <View style={styles.summaryRow}>
          <View
            style={[
              styles.summaryStatusPill,
              {
                backgroundColor: needsFreshPreview ? 'rgba(250, 219, 126, 0.28)' : glassStrong,
                borderColor: needsFreshPreview ? 'rgba(215, 162, 36, 0.28)' : glassBorder,
              },
            ]}
          >
            <Text
              testID={needsFreshPreview ? 'pii-preview-stale-banner' : undefined}
              style={[
                styles.summaryPillText,
                {
                  color: needsFreshPreview ? '#8A6100' : textSecondary,
                },
              ]}
            >
              {previewStatusText}
            </Text>
          </View>

          <View style={styles.summaryMetaWrap}>
            {expiresInMinutes !== null ? (
              <View
                style={[
                  styles.summaryMetaChip,
                  {
                    backgroundColor: glassStrong,
                    borderColor: glassBorder,
                  },
                ]}
              >
                <Text style={[styles.summaryMeta, { color: textTertiary }]}>
                  expires in ~{expiresInMinutes} min
                </Text>
              </View>
            ) : null}
            {redactionCounts.length > 0 ? (
              <View
                style={[
                  styles.summaryMetaChip,
                  {
                    backgroundColor: glassStrong,
                    borderColor: glassBorder,
                  },
                ]}
              >
                <Text style={[styles.summaryMeta, { color: textTertiary }]}>
                  {redactionCounts.length} grouped redaction{redactionCounts.length > 1 ? 's' : ''}
                </Text>
              </View>
            ) : null}
            {providerLabel ? (
              <View
                style={[
                  styles.summaryMetaChip,
                  {
                    backgroundColor: glassStrong,
                    borderColor: glassBorder,
                  },
                ]}
              >
                <Text style={[styles.summaryMeta, { color: textTertiary }]}>{providerLabel}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {hasMedia ? <View style={styles.mediaStack}>{mediaItems.map(renderMediaItem)}</View> : null}

        <View
          style={[
            styles.textPanel,
            {
              backgroundColor: glassStrong,
              borderColor: glassBorder,
            },
          ]}
        >
          <View style={styles.textPanelHeader}>
            <Text style={[styles.textPanelLabel, { color: text }]}>
              {showingPreview ? 'Preview text' : 'Draft text'}
            </Text>
            {!showingPreview ? (
              <Text style={[styles.textPanelHint, { color: textTertiary }]}>
                Original content restored
              </Text>
            ) : null}
          </View>
          <Textarea
            testID="pii-preview-text-input"
            value={currentEditorValue}
            onChangeText={handleTextChange}
            placeholder={isPreviewing ? 'Preparing preview...' : 'Preview will appear here'}
            placeholderTextColor={muted}
            minHeight={104}
            maxHeight={260}
            style={[
              styles.previewTextarea,
              {
                backgroundColor: 'transparent',
                color: text,
              },
            ]}
            editable={Boolean(draftReq) && !isPreviewing && !isSending}
          />
        </View>

        {showingPreview && preview?.urls?.length ? (
          <View
            testID="pii-preview-links"
            style={[styles.textPanel, { backgroundColor: glassStrong, borderColor: glassBorder }]}
          >
            <Text style={[styles.textPanelLabel, { color: text }]}>Links sent in full</Text>
            <Text style={[styles.toggleDescription, { color: muted }]}>
              The model provider gets these addresses unredacted and may open them. To keep one out, delete it from the text.
            </Text>
            {preview.urls.map((url) => (
              <Text key={url} style={[styles.toggleDescription, { color: text }]}>
                {url}
              </Text>
            ))}
          </View>
        ) : null}

        {showingPreview && preview?.context ? (
          <View
            testID="pii-preview-context"
            style={[styles.textPanel, { backgroundColor: glassStrong, borderColor: glassBorder }]}
          >
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: contextOpen }}
              onPress={() => {
                hapticLight();
                setContextOpen((current) => !current);
              }}
            >
              <Text style={[styles.textPanelLabel, { color: text }]}>
                Earlier messages sent with it · {contextOpen ? 'Hide' : 'Show'}
              </Text>
            </TouchableOpacity>
            {contextOpen ? (
              <Text style={[styles.toggleDescription, { color: text }]}>{preview.context}</Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.inlineToggleHeader}>
          <Text style={[styles.inlineToggleTitle, { color: text }]}>PII Redaction required</Text>
          <TouchableOpacity
            disabled={!localSkipAll}
            onPress={() => {
              hapticLight();
              setLocalSkipAll(false);
              queuePreviewRefresh();
            }}
            style={[
              styles.switchTrack,
              {
                justifyContent: localSkipAll ? 'flex-start' : 'flex-end',
                backgroundColor: localSkipAll ? glassStrong : brandBlueStrong,
              },
            ]}
          >
            <View style={styles.switchThumb} />
          </TouchableOpacity>
        </View>

        <View style={styles.chipsRow}>
          {redactionCounts.map((count) => {
            // The enclave may hide types that this version does not know: they cannot be turned off.
            const isKnown = Object.prototype.hasOwnProperty.call(entityLabels, count.entityType);
            const active =
              !localSkipAll &&
              localRedactText &&
              (!isKnown || localEntities.includes(count.entityType as PiiEntity));
            return (
              <TouchableOpacity
                key={count.entityType}
                disabled={!isKnown}
                accessibilityState={{ selected: active, disabled: !isKnown }}
                onPress={() => {
                  hapticLight();
                  setLocalSkipAll(false);
                  setLocalRedactText(true);
                  setLocalEntities((current) =>
                    toggleInArray(current, count.entityType as PiiEntity)
                  );
                  queuePreviewRefresh();
                }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? brandBlueStrong : glassStrong,
                    borderColor: active ? brandBlueStrong : glassBorder,
                  },
                ]}
              >
                <Text style={[styles.chipText, { color: active ? '#FFFFFF' : textSecondary }]}>
                  {count.label}
                  {count.count > 1 ? ` (${count.count})` : ''}
                </Text>
              </TouchableOpacity>
            );
          })}

          {imageCount > 0 ? (
            <TouchableOpacity
              disabled={localRedactImage}
              onPress={() => {
                hapticLight();
                setLocalSkipAll(false);
                setLocalRedactImage((current) => !current || localSkipAll);
                queuePreviewRefresh();
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: !localSkipAll && localRedactImage ? brandBlueStrong : glassStrong,
                  borderColor: !localSkipAll && localRedactImage ? brandBlueStrong : glassBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: !localSkipAll && localRedactImage ? '#FFFFFF' : textSecondary },
                ]}
              >
                Image{imageCount > 1 ? ` (${imageCount})` : ''}
              </Text>
            </TouchableOpacity>
          ) : null}

          {pdfCount > 0 ? (
            <TouchableOpacity
              disabled={localRedactPdf}
              onPress={() => {
                hapticLight();
                setLocalSkipAll(false);
                setLocalRedactPdf((current) => !current || localSkipAll);
                queuePreviewRefresh();
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: !localSkipAll && localRedactPdf ? brandBlueStrong : glassStrong,
                  borderColor: !localSkipAll && localRedactPdf ? brandBlueStrong : glassBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: !localSkipAll && localRedactPdf ? '#FFFFFF' : textSecondary },
                ]}
              >
                PDF{pdfCount > 1 ? ` (${pdfCount})` : ''}
              </Text>
            </TouchableOpacity>
          ) : null}

          {csvCount > 0 ? (
            <TouchableOpacity
              disabled={localRedactCsv}
              onPress={() => {
                hapticLight();
                setLocalSkipAll(false);
                setLocalRedactCsv((current) => !current || localSkipAll);
                queuePreviewRefresh();
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: !localSkipAll && localRedactCsv ? brandBlueStrong : glassStrong,
                  borderColor: !localSkipAll && localRedactCsv ? brandBlueStrong : glassBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: !localSkipAll && localRedactCsv ? '#FFFFFF' : textSecondary },
                ]}
              >
                CSV{csvCount > 1 ? ` (${csvCount})` : ''}
              </Text>
            </TouchableOpacity>
          ) : null}

          {imageCount > 0 ? (
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                setLocalSkipAll(false);
                setLocalRedactImage(true);
                setLocalFaceBlur((current) => !current);
                queuePreviewRefresh();
              }}
              style={[
                styles.chip,
                {
                  backgroundColor:
                    !localSkipAll && localRedactImage && localFaceBlur ? brandBlueStrong : glassStrong,
                  borderColor:
                    !localSkipAll && localRedactImage && localFaceBlur ? brandBlueStrong : glassBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  {
                    color:
                      !localSkipAll && localRedactImage && localFaceBlur
                        ? '#FFFFFF'
                        : textSecondary,
                  },
                ]}
              >
                Face Blur
              </Text>
            </TouchableOpacity>
          ) : null}

          {redactionCounts.length === 0 && imageCount === 0 && pdfCount === 0 && csvCount === 0 ? (
            <Text style={[styles.noDetectionsText, { color: textTertiary }]}>
              No grouped redactions detected in this preview.
            </Text>
          ) : null}
        </View>

        <View style={styles.footerRow}>
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              setAdvancedOpen((current) => !current);
            }}
            testID="pii-advanced-controls-toggle"
            style={[
              styles.advancedToggleButton,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
              },
            ]}
          >
            <Text style={[styles.advancedToggleText, { color: text }]}>Advanced controls</Text>
            <View style={advancedOpen ? styles.advancedToggleIconOpen : undefined}>
              <ChevronDownIcon size={14} color={text} />
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              if (!preview || needsFreshPreview) {
                handleRepreview();
                return;
              }
              handleSend();
            }}
            disabled={!draftReq || isSending || (isPreviewing && !preview)}
            testID="pii-preview-primary-button"
            style={[
              styles.sendButton,
              {
                backgroundColor:
                  !draftReq || isSending || (isPreviewing && !preview)
                    ? surfaceSecondary
                    : brandBlueStrong,
                borderColor: border,
              },
            ]}
          >
            <Text style={styles.sendButtonText}>{primaryButtonLabel}</Text>
            <ArrowUpIcon size={14} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {advancedOpen ? (
        <View
          style={[
            styles.advancedPanel,
            {
              backgroundColor: glass,
              borderColor: glassBorder,
            },
          ]}
        >
          <Text style={[styles.advancedLead, { color: textSecondary }]}>
            Changes below mark the preview stale. Refresh the preview to inspect the updated result.
          </Text>

          <View
            style={[
              styles.searchWrap,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
              },
            ]}
          >
            <TextInput
              value={entitySearch}
              onChangeText={setEntitySearch}
              placeholder="Search entities"
              placeholderTextColor={muted}
              style={[styles.searchInput, { color: text }]}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
            />
          </View>

          <View style={styles.advancedSection}>
            <Text style={[styles.sectionTitle, { color: text }]}>Redaction coverage</Text>
            <ToggleRow
              label="Enable PII redaction"
              description="All media must be redacted before sending."
              disabled={!localSkipAll}
              checked={!localSkipAll}
              onPress={() => {
                hapticLight();
                setLocalSkipAll((current) => !current);
                queuePreviewRefresh();
              }}
            />
            <ToggleRow
              label="Redact text"
              description="Replace matching entities inside the prompt text."
              checked={localRedactText}
              disabled={localSkipAll || localRedactText}
              onPress={() => {
                hapticLight();
                setLocalRedactText((current) => !current);
                queuePreviewRefresh();
              }}
            />
            <ToggleRow
              label="Redact images"
              description="Apply redaction to attached images."
              checked={localRedactImage}
              disabled={localSkipAll || localRedactImage || imageCount === 0}
              onPress={() => {
                hapticLight();
                setLocalRedactImage((current) => !current);
                queuePreviewRefresh();
              }}
            />
            <ToggleRow
              label="Redact PDFs"
              description="Apply redaction to attached PDFs."
              checked={localRedactPdf}
              disabled={localSkipAll || localRedactPdf || pdfCount === 0}
              onPress={() => {
                hapticLight();
                setLocalRedactPdf((current) => !current);
                queuePreviewRefresh();
              }}
            />
            <ToggleRow
              label="Redact CSVs"
              description="Apply redaction to attached CSV files."
              checked={localRedactCsv}
              disabled={localSkipAll || localRedactCsv || csvCount === 0}
              onPress={() => {
                hapticLight();
                setLocalRedactCsv((current) => !current);
                queuePreviewRefresh();
              }}
            />
            <ToggleRow
              label="Blur faces"
              description="Blur faces inside images when image redaction is active."
              checked={localFaceBlur}
              disabled={localSkipAll || !localRedactImage || imageCount === 0}
              onPress={() => {
                hapticLight();
                setLocalFaceBlur((current) => !current);
                queuePreviewRefresh();
              }}
            />
          </View>

          <View style={styles.advancedSection}>
            <Text style={[styles.sectionTitle, { color: text }]}>Preview behavior</Text>
            <ToggleRow
              label="Include redacted media in preview"
              description="Show redacted images, PDFs, and CSVs in the preview when available."
              checked={localIncludeRedactedMedia}
              onPress={() => {
                hapticLight();
                setLocalIncludeRedactedMedia((current) => !current);
                queuePreviewRefresh();
              }}
            />
          </View>

          <View style={styles.advancedSection}>
            <Text style={[styles.sectionTitle, { color: text }]}>Face detection method</Text>
            <View style={styles.methodRow}>
              <MethodChip
                label="Auto"
                active={localFaceMethod === 'auto'}
                disabled={localSkipAll || !localRedactImage || imageCount === 0}
                onPress={() => {
                  hapticLight();
                  setLocalFaceMethod('auto');
                  queuePreviewRefresh();
                }}
              />
              <MethodChip
                label="OpenCV"
                active={localFaceMethod === 'opencv'}
                disabled={localSkipAll || !localRedactImage || imageCount === 0}
                onPress={() => {
                  hapticLight();
                  setLocalFaceMethod('opencv');
                  queuePreviewRefresh();
                }}
              />
            </View>
            <StepperControl
              label="Face detection strength"
              value={localFaceDetectionStrength}
              disabled={localSkipAll || !localRedactImage || !localFaceBlur || imageCount === 0}
              onChange={(nextValue) => {
                setLocalFaceDetectionStrength(nextValue);
                queuePreviewRefresh();
              }}
            />
            <StepperControl
              label="Face blur strength"
              value={localFaceBlurStrength}
              disabled={localSkipAll || !localRedactImage || !localFaceBlur || imageCount === 0}
              onChange={(nextValue) => {
                setLocalFaceBlurStrength(nextValue);
                queuePreviewRefresh();
              }}
            />
          </View>

          <View style={styles.advancedSection}>
            <Text style={[styles.sectionTitle, { color: text }]}>PII entities</Text>
            {filteredCategories.map((category) => (
              <View key={category.title} style={styles.entityCategory}>
                <Text style={[styles.sectionTitle, { color: text }]}>{category.title}</Text>
                <View style={styles.entityList}>
                  {category.entities.map((entity) => {
                    const active = localEntities.includes(entity);
                    return (
                      <ToggleRow
                        key={entity}
                        label={entityLabels[entity]}
                        checked={active}
                        disabled={localSkipAll}
                        onPress={() => {
                          hapticLight();
                          setLocalSkipAll(false);
                          setLocalEntities((current) => toggleInArray(current, entity));
                          queuePreviewRefresh();
                        }}
                      />
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  modelControlsWrap: {
    flexGrow: 1,
    minWidth: 180,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  backButton: {
    minHeight: 34,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backButtonText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  previewBody: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 14,
  },
  statusWrap: {
    gap: 8,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '500',
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  summaryRow: {
    gap: 8,
  },
  summaryStatusPill: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  summaryPillText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  summaryMetaWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  summaryMetaChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  summaryMeta: {
    fontSize: 11,
    fontWeight: '600',
  },
  mediaStack: {
    gap: 12,
  },
  mediaCard: {
    width: '100%',
    borderRadius: 20,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
  mediaHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  mediaTitle: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  mediaBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  mediaBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  previewImageFrame: {
    borderRadius: 18,
    overflow: 'hidden',
  },
  previewImage: {
    width: '100%',
    aspectRatio: 1.45,
  },
  mediaEmptyState: {
    minHeight: 118,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    justifyContent: 'center',
  },
  mediaEmptyText: {
    fontSize: 12,
    lineHeight: 18,
  },
  pdfBody: {
    minHeight: 132,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
    justifyContent: 'center',
  },
  pdfLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  pdfHint: {
    fontSize: 12,
    lineHeight: 18,
  },
  pdfOpenButton: {
    alignSelf: 'flex-start',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  pdfOpenButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  csvCardBody: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    gap: 10,
  },
  csvTable: {
    borderRadius: 12,
    overflow: 'hidden',
  },
  csvHeaderRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },
  csvHeaderCell: {
    minWidth: 120,
    maxWidth: 180,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRightWidth: 1,
  },
  csvHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  csvRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },
  csvCell: {
    minWidth: 120,
    maxWidth: 180,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRightWidth: 1,
  },
  csvCellText: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  csvFooterText: {
    fontSize: 11,
    fontWeight: '600',
  },
  textPanel: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 8,
    gap: 8,
  },
  textPanelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  textPanelLabel: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
    textTransform: 'uppercase',
  },
  textPanelHint: {
    fontSize: 11,
  },
  previewTextarea: {
    borderWidth: 0,
    paddingHorizontal: 4,
    paddingVertical: 0,
    fontSize: 14,
    lineHeight: 20,
    borderRadius: 0,
  },
  inlineToggleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  inlineToggleTitle: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  switchTrack: {
    width: 46,
    height: 26,
    borderRadius: 999,
    paddingHorizontal: 4,
    alignItems: 'center',
    flexDirection: 'row',
  },
  switchThumb: {
    width: 18,
    height: 18,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  noDetectionsText: {
    fontSize: 12,
    lineHeight: 17,
  },
  footerRow: {
    gap: 10,
  },
  advancedToggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    width: '100%',
  },
  advancedToggleText: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  advancedToggleIconOpen: {
    transform: [{ rotate: '180deg' }],
  },
  sendButton: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
    width: '100%',
  },
  sendButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  advancedPanel: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
  advancedLead: {
    fontSize: 12,
    lineHeight: 18,
  },
  searchWrap: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  searchInput: {
    minHeight: 36,
    fontSize: 14,
  },
  advancedSection: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },
  toggleCheckbox: {
    width: 18,
    height: 18,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  toggleCopy: {
    flex: 1,
    gap: 2,
  },
  toggleLabel: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  toggleDescription: {
    fontSize: 12,
    lineHeight: 17,
  },
  methodRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  methodChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  methodChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  stepperCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    gap: 8,
  },
  stepperHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  stepperLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  stepperValue: {
    fontSize: 12,
    fontWeight: '600',
  },
  stepperButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  stepperButton: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperButtonText: {
    fontSize: 20,
    fontWeight: '500',
    lineHeight: 22,
  },
  entityCategory: {
    gap: 8,
  },
  entityList: {
    gap: 8,
  },
});
