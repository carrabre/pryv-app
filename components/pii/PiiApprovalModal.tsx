/**
 * PII Approval Modal
 * Preview and approve redacted payloads before sending.
 */

import React, { useEffect, useMemo, useState } from 'react';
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
import {
  entityCategories,
  entityLabels,
  type PiiEntity,
  type PiiSettings,
} from '@/constants/pii';
import type { ContentPart, PiiPreviewResponse, PromptRequestBase } from '@/lib/pii/types';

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
  preview: PiiPreviewResponse | null;
  draftReq: PromptRequestBase | null;
  piiSettings: PiiSettings;
  isPreviewing: boolean;
  isApproving: boolean;
  isSending: boolean;
  errorMessage?: string | null;
  onRepreview: (nextSettings: PiiSettings, knobs: PiiPreviewKnobs) => void;
  onApproveAndSend: (nextContent: string) => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const toFixed = (value: number, digits = 2) => value.toFixed(digits);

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

export function PiiApprovalModal({
  visible,
  onClose,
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
  const background = useThemeColor({}, 'background');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const muted = useThemeColor({}, 'mutedForeground');
  const inputBackground = useThemeColor({}, 'inputBackground');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const destructive = useThemeColor({}, 'destructive');
  const card = useThemeColor({}, 'card');

  const [editableCleanPrompt, setEditableCleanPrompt] = useState('');
  const [hasEditedPrompt, setHasEditedPrompt] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPiiParameters, setShowPiiParameters] = useState(false);
  const [revealOriginals, setRevealOriginals] = useState(false);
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

  useEffect(() => {
    if (!visible) return;

    setShowSettings(false);
    setShowPiiParameters(false);
    setRevealOriginals(false);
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

  const piiParameters =
    preview?.piiParameters ?? (preview?.preview as any)?.piiParameters ?? {};
  const piiParametersEntries = useMemo(
    () => Object.entries(piiParameters || {}),
    [piiParameters]
  );
  const hasPiiParameters = piiParametersEntries.length > 0;

  const contentForModel = preview?.preview?.contentForModel ?? null;
  const contentParts = Array.isArray(contentForModel)
    ? (contentForModel as ContentPart[])
    : null;
  const previewPromptText = useMemo(() => {
    if (typeof contentForModel === 'string') {
      return contentForModel;
    }
    if (!Array.isArray(contentForModel)) {
      return null;
    }
    const textPart = contentForModel.find((part) => part?.type === 'input_text');
    const textValue = (textPart as any)?.text;
    return typeof textValue === 'string' ? textValue : null;
  }, [contentForModel]);
  const promptDisplayText = useMemo(() => {
    if (!revealOriginals || !hasPiiParameters) {
      return editableCleanPrompt;
    }
    return hydrateContentWithPii(editableCleanPrompt, piiParameters).text;
  }, [editableCleanPrompt, hasPiiParameters, piiParameters, revealOriginals]);

  const hasMedia = Boolean(
    contentParts?.some(
      (part) => part?.type === 'input_image' || part?.type === 'input_pdf'
    )
  );

  const hasImages = Boolean((draftReq as any)?.images?.length);
  const hasPdfs = Boolean((draftReq as any)?.pdfs?.length);

  useEffect(() => {
    if (!visible || hasEditedPrompt) return;
    const nextPrompt = previewPromptText ?? draftReq?.message?.content ?? '';
    setEditableCleanPrompt(nextPrompt);
  }, [draftReq, hasEditedPrompt, previewPromptText, visible]);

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
            borderColor: value ? brandBlue : border,
            backgroundColor: value ? brandBlue : 'transparent',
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
    const enabledCount = visibleEntities.filter((entity) => localEntities.includes(entity)).length;

    return (
      <View key={title} style={styles.entityCategory}>
        <Text style={[styles.entityHeader, { color: muted }]}>
          {title} ({enabledCount}/{visibleEntities.length})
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
                    borderColor: active ? brandBlue : border,
                    backgroundColor: active ? brandBlue : 'transparent',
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

    onRepreview(nextSettings, {
      redactText: localRedactText,
      redactImage: localRedactImage,
      redactPdf: localRedactPdf,
      includeRedactedMedia: localIncludeRedactedMedia,
      scoreThreshold: localScoreThreshold,
      faceBlur: localFaceBlur,
      faceMethod: localFaceMethod,
      faceDetectionStrength: localFaceDetectionStrength,
      faceBlurStrength: localFaceBlurStrength,
    });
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

  const renderImagePart = (part: ContentPart, index: number) => {
    const originalSource =
      (part as any).image_url ?? (part as any).imageUrl ?? (part as any).url ?? (part as any).image;
    let redactedSource =
      (part as any).redacted_image_url ??
      (part as any).redactedImageUrl ??
      (part as any).image_url_redacted ??
      (part as any).redacted;

    if (!redactedSource && typeof originalSource === 'object' && originalSource) {
      const originalObj = originalSource as any;
      redactedSource =
        originalObj.redacted ?? originalObj.redacted_url ?? originalObj.redactedUrl ?? null;
    }

    const original = extractImageUrl(originalSource);
    const redacted = extractImageUrl(redactedSource);

    const originalUrl = original.url
      ? cacheBustMediaUrl(original.url, previewNonce)
      : null;
    const redactedUrl = redacted.url
      ? cacheBustMediaUrl(redacted.url, previewNonce)
      : null;

    return (
      <View key={`image-${index}`} style={styles.mediaBlock}>
        <Text style={[styles.sectionTitle, { color: muted }]}>Image {index + 1}</Text>
        <View style={styles.mediaRow}>
          <View style={[styles.mediaCard, { backgroundColor: inputBackground, borderColor: border }]}>
            <Text style={[styles.mediaLabel, { color: muted }]}>Original</Text>
            {original.omitted ? (
              <Text style={[styles.mediaHint, { color: muted }]}>Original media omitted.</Text>
            ) : originalUrl ? (
              <Pressable
                onPress={() => setZoomedImage({ uri: originalUrl, label: 'Original' })}
                accessibilityRole="button"
                accessibilityLabel="Open original image preview"
              >
                <Image source={{ uri: originalUrl }} style={styles.previewImage} />
              </Pressable>
            ) : (
              <Text style={[styles.mediaHint, { color: muted }]}>No image available.</Text>
            )}
          </View>
          <View style={[styles.mediaCard, { backgroundColor: inputBackground, borderColor: border }]}>
            <Text style={[styles.mediaLabel, { color: muted }]}>Redacted</Text>
            {redacted.omitted ? (
              <Text style={[styles.mediaHint, { color: muted }]}
              >
                Redacted media omitted. Enable "Include redacted media" to view.
              </Text>
            ) : redactedUrl ? (
              <Pressable
                onPress={() => setZoomedImage({ uri: redactedUrl, label: 'Redacted' })}
                accessibilityRole="button"
                accessibilityLabel="Open redacted image preview"
              >
                <Image source={{ uri: redactedUrl }} style={styles.previewImage} />
              </Pressable>
            ) : (
              <Text style={[styles.mediaHint, { color: muted }]}>No redacted image.</Text>
            )}
          </View>
        </View>
      </View>
    );
  };

  const renderPdfPart = (part: ContentPart, index: number) => {
    const originalValue =
      (part as any).pdf_url ?? (part as any).pdfUrl ?? (part as any).url ?? (part as any).pdf;
    const redactedValue =
      (part as any).redacted_pdf_url ?? (part as any).redactedPdfUrl ?? (part as any).redacted;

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
                {hasMedia && contentParts
                  ? contentParts.map((part, index) => {
                      if (part?.type === 'input_image') {
                        return renderImagePart(part, index);
                      }
                      if (part?.type === 'input_pdf') {
                        return renderPdfPart(part, index);
                      }
                      return null;
                    })
                  : null}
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
              title={isPreviewing ? 'Previewing...' : 'Re-preview'}
              variant="outline"
              onPress={handleRepreview}
              disabled={!draftReq || isPreviewing || isApproving || isSending}
              style={styles.footerButton}
            />
            <Button
              title={isApproving || isSending ? 'Sending...' : 'Approve & Send'}
              onPress={() => onApproveAndSend(editableCleanPrompt)}
              disabled={!preview || isPreviewing || isApproving || isSending}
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
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modal: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    maxHeight: '92%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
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
    padding: 20,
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
    borderRadius: 16,
    padding: 16,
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
  mediaCard: {
    flex: 1,
    borderRadius: 12,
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
    borderRadius: 16,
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
    borderRadius: 6,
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
