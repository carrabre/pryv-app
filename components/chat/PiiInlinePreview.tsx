import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { ModelSelector } from '@/components/chat/ModelSelector';
import { Textarea } from '@/components/ui/Textarea';
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  FileIcon,
  XIcon,
} from '@/components/icons';
import { DEFAULT_PII_ENTITIES, entityCategories, entityLabels, type PiiEntity, type PiiSettings } from '@/constants/pii';
import { type ModelId } from '@/constants/models';
import { useThemeColor } from '@/hooks/useThemeColor';
import type {
  ContentPart,
  PiiPreviewKnobs,
  PiiPreviewResponse,
  PromptImageInput,
  PromptPdfInput,
  PromptRequestBase,
} from '@/lib/pii/types';
import type { Attachment } from '@/utils/attachments';
import { hapticLight } from '@/utils/haptics';
import { hydrateContentWithPii, summarizePiiPlaceholders } from '@/utils/piiSegments';
import {
  cacheBustPiiMediaUrl,
  extractPiiPreviewImageUrl,
  extractPiiPreviewPdfSource,
  getPiiPreviewCleanPrompt,
  getPiiPreviewContentParts,
  getPiiPreviewParameters,
  getPiiPreviewText,
  isPiiPreviewImagePart,
  isPiiPreviewPdfPart,
} from '@/utils/piiPreview';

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
  }) => void;
  onSend: (draftText: string) => void;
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
    <View style={[styles.stepperCard, { backgroundColor: card, borderColor: border, opacity: disabled ? 0.5 : 1 }]}>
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
  const imageParts = useMemo(
    () => previewParts.filter((part) => isPiiPreviewImagePart(part)),
    [previewParts]
  );
  const pdfParts = useMemo(
    () => previewParts.filter((part) => isPiiPreviewPdfPart(part)),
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

  const rawDraftText = draftText ?? draftReq?.message.content ?? '';
  const transportDraftText = draftReq?.message.content ?? '';
  const previewCleanPrompt = getPiiPreviewCleanPrompt(preview);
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
    typeof draftReq?.piiConfig?.image?.scoreThreshold === 'number'
      ? clamp(draftReq.piiConfig.image.scoreThreshold)
      : typeof draftReq?.piiConfig?.pdf?.scoreThreshold === 'number'
      ? clamp(draftReq.piiConfig.pdf.scoreThreshold)
      : 0.5;
  const previewIdentity = `${draftReq?.message.id ?? 'none'}:${preview?.draftId ?? preview?.draftDigest ?? 'none'}`;
  const hasMedia = imageItems.length > 0 || pdfItems.length > 0;
  const previewNonce = preview?.draftDigest ?? preview?.draftId ?? '';
  const redactionCounts = useMemo(
    () => summarizePiiPlaceholders(Object.keys(piiParameters)),
    [piiParameters]
  );
  const imageCount = imageItems.length;
  const pdfCount = pdfItems.length;

  const [editorValue, setEditorValue] = useState(previewSnapshotText);
  const [previewVisible, setPreviewVisible] = useState(Boolean(preview));
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [entitySearch, setEntitySearch] = useState('');
  const [localSkipAll, setLocalSkipAll] = useState(draftSkipAll);
  const [localEntities, setLocalEntities] = useState<PiiEntity[]>(draftEntities);
  const [localIncludeRedactedMedia, setLocalIncludeRedactedMedia] = useState(
    draftIncludeRedactedMedia
  );
  const [localRedactText, setLocalRedactText] = useState(draftRedactText);
  const [localRedactImage, setLocalRedactImage] = useState(draftRedactImage);
  const [localRedactPdf, setLocalRedactPdf] = useState(draftRedactPdf);
  const [localFaceBlur, setLocalFaceBlur] = useState(draftFaceBlur);
  const [localScoreThreshold, setLocalScoreThreshold] = useState(draftScoreThreshold);
  const [localFaceMethod, setLocalFaceMethod] = useState<'auto' | 'opencv'>(draftFaceMethod);
  const [localFaceDetectionStrength, setLocalFaceDetectionStrength] = useState(
    draftFaceDetectionStrength
  );
  const [localFaceBlurStrength, setLocalFaceBlurStrength] = useState(draftFaceBlurStrength);
  const [localModelId, setLocalModelId] = useState<ModelId>((draftReq?.modelId as ModelId) || selectedModel);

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
    setLocalFaceBlur(draftFaceBlur);
    setLocalScoreThreshold(draftScoreThreshold);
    setLocalFaceMethod(draftFaceMethod);
    setLocalFaceDetectionStrength(draftFaceDetectionStrength);
    setLocalFaceBlurStrength(draftFaceBlurStrength);
    setLocalModelId(((draftReq?.modelId as ModelId) || selectedModel) as ModelId);
  }, [
    draftEntities,
    draftFaceBlur,
    draftFaceBlurStrength,
    draftFaceDetectionStrength,
    draftFaceMethod,
    draftIncludeRedactedMedia,
    draftRedactImage,
    draftRedactPdf,
    draftRedactText,
    draftScoreThreshold,
    draftSkipAll,
    preview,
    previewIdentity,
    previewSnapshotText,
    selectedModel,
    draftReq?.modelId,
  ]);

  const restoreVisiblePii = (value: string) => hydrateContentWithPii(value, piiParameters).text;
  const currentEditorValue = editorValue;
  const promptNeedsRepreview = Boolean(preview) && currentEditorValue !== previewSnapshotText;
  const configNeedsRepreview =
    localModelId !== ((draftReq?.modelId as ModelId) || selectedModel) ||
    localSkipAll !== draftSkipAll ||
    localIncludeRedactedMedia !== draftIncludeRedactedMedia ||
    localRedactText !== draftRedactText ||
    localRedactImage !== draftRedactImage ||
    localRedactPdf !== draftRedactPdf ||
    localFaceBlur !== draftFaceBlur ||
    Math.abs(localScoreThreshold - draftScoreThreshold) > 0.001 ||
    localFaceMethod !== draftFaceMethod ||
    Math.abs(localFaceDetectionStrength - draftFaceDetectionStrength) > 0.001 ||
    Math.abs(localFaceBlurStrength - draftFaceBlurStrength) > 0.001 ||
    !arraysEqual(localEntities, draftEntities);
  const needsFreshPreview = promptNeedsRepreview || configNeedsRepreview || (!preview && !isPreviewing);
  const showingPreview = Boolean(preview) && previewVisible && !needsFreshPreview;
  const previewStatusText = promptNeedsRepreview
    ? 'Preview is stale. Refresh it to review the latest draft.'
    : configNeedsRepreview
    ? 'Preview is stale. Refresh it to apply your latest controls.'
    : showingPreview
    ? 'Review exactly what will be sent.'
    : 'Original draft content is restored until you refresh the preview.';
  const primaryButtonLabel = !preview && isPreviewing
    ? 'Generating preview...'
    : !preview
    ? 'Show Preview'
    : needsFreshPreview
    ? 'Refresh Preview'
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
    scoreThreshold: localScoreThreshold,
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
    });
  };

  const handleSend = () => {
    if (!preview || !draftReq || needsFreshPreview || isPreviewing || isSending) {
      return;
    }
    hapticLight();
    onSend(restoreVisiblePii(currentEditorValue));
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
        ? 'Redacted media is hidden. Enable media preview in advanced controls to inspect it.'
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
          <Image source={{ uri: activeUrl }} style={styles.previewImage} resizeMode="cover" />
        ) : (
          <View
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
          <Text style={[styles.pdfLabel, { color: text }]} numberOfLines={1}>
            {pdfName}
          </Text>
          {activeSource.omitted ? (
            <Text style={[styles.pdfHint, { color: muted }]}>
              {label === 'Redacted'
                ? 'Redacted PDF is hidden. Enable media preview in advanced controls to inspect it.'
                : 'Original PDF omitted.'}
            </Text>
          ) : activeUrl ? (
            <TouchableOpacity
              onPress={async () => {
                try {
                  hapticLight();
                  await Linking.openURL(activeUrl);
                } catch (error) {
                  console.error('Failed to open PDF preview', error);
                }
              }}
              style={[styles.pdfOpenButton, { backgroundColor: brandBlueStrong }]}
            >
              <Text style={styles.pdfOpenButtonText}>Open</Text>
            </TouchableOpacity>
          ) : activeSource.base64 ? (
            <Text style={[styles.pdfHint, { color: muted }]}>
              Inline PDF preview is not available on mobile.
            </Text>
          ) : (
            <Text style={[styles.pdfHint, { color: muted }]}>
              {label === 'Redacted' ? 'Preview PDF unavailable.' : 'No PDF available.'}
            </Text>
          )}
        </View>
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
          {preview?.expiresAt ? (
            <Text style={[styles.summaryMeta, { color: textTertiary }]}>
              expires ~{Math.max(0, Math.ceil((preview.expiresAt - Date.now()) / 60000))} min
            </Text>
          ) : null}
        </View>

        {hasMedia ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.mediaRow}
            style={styles.mediaScroll}
          >
            {imageItems.map(renderImageItem)}
            {pdfItems.map(renderPdfItem)}
          </ScrollView>
        ) : null}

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
              <Text style={[styles.textPanelHint, { color: textTertiary }]}>Original content restored</Text>
            ) : null}
          </View>
          <Textarea
            testID="pii-preview-text-input"
            value={currentEditorValue}
            onChangeText={handleTextChange}
            placeholder={isPreviewing ? 'Preparing preview...' : 'Preview will appear here'}
            placeholderTextColor={muted}
            minHeight={88}
            maxHeight={240}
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

        <View style={styles.inlineToggleHeader}>
          <Text style={[styles.inlineToggleTitle, { color: text }]}>PII Redaction</Text>
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              const nextSkipAll = !localSkipAll;
              setLocalSkipAll(nextSkipAll);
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
            const active = !localSkipAll && localRedactText && localEntities.includes(count.entityType as PiiEntity);
            return (
              <TouchableOpacity
                key={count.entityType}
                onPress={() => {
                  if (count.entityType === 'UNKNOWN') {
                    return;
                  }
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
                <Text style={[styles.chipText, { color: '#FFFFFF' }]}>
                  {count.label}
                  {count.count > 1 ? ` (${count.count})` : ''}
                </Text>
              </TouchableOpacity>
            );
          })}

          {imageCount > 0 ? (
            <TouchableOpacity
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
              <Text style={[styles.chipText, { color: '#FFFFFF' }]}>Image{imageCount > 1 ? ` (${imageCount})` : ''}</Text>
            </TouchableOpacity>
          ) : null}

          {pdfCount > 0 ? (
            <TouchableOpacity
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
              <Text style={[styles.chipText, { color: '#FFFFFF' }]}>PDF{pdfCount > 1 ? ` (${pdfCount})` : ''}</Text>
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
              <Text style={[styles.chipText, { color: '#FFFFFF' }]}>Face Blur</Text>
            </TouchableOpacity>
          ) : null}

          {redactionCounts.length === 0 && imageCount === 0 && pdfCount === 0 ? (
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
            <ToggleRow
              label="Enable PII redaction"
              description="Turn redaction on or off for the next preview."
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
              disabled={localSkipAll}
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
              disabled={localSkipAll || imageCount === 0}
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
              disabled={localSkipAll || pdfCount === 0}
              onPress={() => {
                hapticLight();
                setLocalRedactPdf((current) => !current);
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
            <ToggleRow
              label="Include redacted media in preview"
              description="Show redacted images and PDFs inside preview cards when available."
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
          </View>

          <View style={styles.advancedSection}>
            <StepperControl
              label="Redaction strictness"
              value={localScoreThreshold}
              onChange={(nextValue) => {
                setLocalScoreThreshold(nextValue);
                queuePreviewRefresh();
              }}
            />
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
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  backButton: {
    minHeight: 32,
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
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 12,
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
    gap: 4,
  },
  summaryPillText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  summaryMeta: {
    fontSize: 11,
  },
  mediaScroll: {
    maxHeight: 192,
  },
  mediaRow: {
    gap: 10,
  },
  mediaCard: {
    width: 170,
    borderRadius: 18,
    borderWidth: 1,
    padding: 10,
    gap: 10,
  },
  mediaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mediaTitle: {
    fontSize: 13,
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
  previewImage: {
    width: '100%',
    height: 102,
    borderRadius: 14,
  },
  mediaEmptyState: {
    minHeight: 102,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    justifyContent: 'center',
  },
  mediaEmptyText: {
    fontSize: 12,
    lineHeight: 17,
  },
  pdfBody: {
    minHeight: 102,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 8,
    justifyContent: 'center',
  },
  pdfLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  pdfHint: {
    fontSize: 12,
    lineHeight: 17,
  },
  pdfOpenButton: {
    alignSelf: 'flex-start',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pdfOpenButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  textPanel: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 6,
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
    width: 44,
    height: 24,
    borderRadius: 999,
    paddingHorizontal: 3,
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  advancedToggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flex: 1,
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
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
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
    padding: 10,
    gap: 10,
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
