import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import { Textarea } from '@/components/ui/Textarea';
import { ArrowUpIcon, EyeIcon, FileIcon, XIcon } from '@/components/icons';
import { useThemeColor } from '@/hooks/useThemeColor';
import { hapticLight } from '@/utils/haptics';
import type { Attachment } from '@/utils/attachments';
import { summarizePiiPlaceholders } from '@/utils/piiSegments';
import type {
  PromptImageInput,
  PromptPdfInput,
  PiiPreviewResponse,
  PromptRequestBase,
  ContentPart,
} from '@/lib/pii/types';
import {
  cacheBustPiiMediaUrl,
  extractPiiPreviewImageUrl,
  extractPiiPreviewPdfSource,
  getPiiPreviewContentParts,
  getPiiPreviewParameters,
  getPiiPreviewText,
  isPiiPreviewImagePart,
  isPiiPreviewPdfPart,
} from '@/utils/piiPreview';

export interface PiiInlinePreviewProps {
  mode: 'manual' | 'required';
  preview: PiiPreviewResponse | null;
  draftReq: PromptRequestBase | null;
  attachments: Attachment[];
  isPreviewing: boolean;
  isSending: boolean;
  errorMessage?: string | null;
  headerAccessory?: React.ReactNode;
  onHidePreview: () => void;
  onTextChange: (nextText: string) => void;
  onSend: () => void;
  onRemoveAttachment: (index: number) => void;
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

export function PiiInlinePreview({
  mode,
  preview,
  draftReq,
  attachments,
  isPreviewing,
  isSending,
  errorMessage,
  headerAccessory,
  onHidePreview,
  onTextChange,
  onSend,
  onRemoveAttachment,
}: PiiInlinePreviewProps) {
  const glass = useThemeColor({}, 'glass');
  const glassStrong = useThemeColor({}, 'glassStrong');
  const glassBorder = useThemeColor({}, 'glassBorder');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const brandBlueStrong = useThemeColor({}, 'brandBlueStrong');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const textTertiary = useThemeColor({}, 'textTertiary');
  const mutedForeground = useThemeColor({}, 'mutedForeground');
  const border = useThemeColor({}, 'border');
  const destructive = useThemeColor({}, 'destructive');
  const popover = useThemeColor({}, 'popover');
  const surfaceSecondary = useThemeColor({}, 'surfaceSecondary');
  const previewAccentIconColor = useThemeColor(
    { light: brandBlue, dark: '#FFFFFF' },
    'iconStrong'
  );
  const previewNeutralIconColor = useThemeColor(
    { light: text, dark: '#FFFFFF' },
    'iconStrong'
  );

  const previewText = useMemo(() => getPiiPreviewText(preview, draftReq), [draftReq, preview]);
  const piiParameters = useMemo(() => getPiiPreviewParameters(preview), [preview]);
  const redactionCounts = useMemo(
    () => summarizePiiPlaceholders(Object.keys(piiParameters)),
    [piiParameters]
  );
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
  const hasMedia = imageItems.length > 0 || pdfItems.length > 0;
  const previewNonce = preview?.draftDigest ?? preview?.draftId ?? '';

  const [mediaModes, setMediaModes] = useState<Record<string, 'original' | 'redacted'>>({});
  const [zoomedImage, setZoomedImage] = useState<{ uri: string; label: string } | null>(null);

  useEffect(() => {
    setMediaModes({});
    setZoomedImage(null);
  }, [preview?.draftDigest, preview?.draftId]);

  const ctaLabel = isPreviewing
    ? 'Previewing...'
    : isSending
    ? mode === 'required'
      ? 'Approving...'
      : 'Sending...'
    : mode === 'required'
    ? 'Approve & Send'
    : 'Send';

  const renderMediaActions = (
    key: string,
    activeMode: 'original' | 'redacted',
    onRemove?: () => void
  ) => {
    return (
      <View style={styles.mediaActions}>
        <TouchableOpacity
          onPress={() => {
            hapticLight();
            setMediaModes((current) => ({
              ...current,
              [key]: activeMode === 'redacted' ? 'original' : 'redacted',
            }));
          }}
          style={[
            styles.mediaActionButton,
            {
              backgroundColor: glassStrong,
              borderColor: glassBorder,
            },
          ]}
        >
          <EyeIcon size={15} color={previewAccentIconColor} />
        </TouchableOpacity>
        {onRemove ? (
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              onRemove();
            }}
            style={[
              styles.mediaActionButton,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
              },
            ]}
          >
            <XIcon size={15} color={previewNeutralIconColor} />
          </TouchableOpacity>
        ) : null}
      </View>
    );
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
    const modeKey = `image-${index}`;
    const activeMode =
      mediaModes[modeKey] ?? (redacted.url || redacted.omitted ? 'redacted' : 'original');
    const activeSource = activeMode === 'original' ? original : redacted;
    const activeUrl = activeSource.url
      ? cacheBustPiiMediaUrl(activeSource.url, previewNonce)
      : null;
    const label = activeMode === 'original' ? 'Original' : 'Redacted';
    const infoText = activeSource.omitted
      ? activeMode === 'redacted'
        ? 'Redacted media omitted.'
        : 'Original media omitted.'
      : !activeUrl
      ? activeMode === 'redacted'
        ? 'No redacted image available.'
        : 'No image available.'
      : null;

    return (
      <View
        key={`image-${index}`}
        style={[
          styles.mediaCard,
          {
            backgroundColor: glass,
            borderColor: glassBorder,
          },
        ]}
      >
        <View style={styles.mediaHeader}>
          <View>
            <Text style={[styles.mediaTitle, { color: text }]}>Image {index + 1}</Text>
            <Text style={[styles.mediaSubtitle, { color: textSecondary }]}>{label}</Text>
          </View>
          {renderMediaActions(
            `image-${index}`,
            activeMode,
            typeof item.attachmentIndex === 'number'
              ? () => onRemoveAttachment(item.attachmentIndex as number)
              : undefined
          )}
        </View>
        {activeUrl ? (
          <Pressable
            onPress={() => setZoomedImage({ uri: activeUrl, label: `Image ${index + 1} ${label}` })}
            style={styles.previewImageWrap}
          >
            <Image source={{ uri: activeUrl }} style={styles.previewImage} resizeMode="cover" />
          </Pressable>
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
            <Text style={[styles.mediaEmptyText, { color: mutedForeground }]}>{infoText}</Text>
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
    const modeKey = `pdf-${index}`;
    const activeMode =
      mediaModes[modeKey] ??
      (redactedValue ? 'redacted' : 'original');
    const activeSource = extractPiiPreviewPdfSource(
      activeMode === 'original' ? originalValue : redactedValue
    );
    const activeUrl = activeSource.url
      ? cacheBustPiiMediaUrl(activeSource.url, previewNonce)
      : null;
    const label = activeMode === 'original' ? 'Original' : 'Redacted';
    const pdfName =
      item.attachment?.name ??
      item.draft?.fileName ??
      activeSource.name ??
      `PDF ${index + 1}`;

    return (
      <View
        key={`pdf-${index}`}
        style={[
          styles.mediaCard,
          {
            backgroundColor: glass,
            borderColor: glassBorder,
          },
        ]}
      >
        <View style={styles.mediaHeader}>
          <View>
            <Text style={[styles.mediaTitle, { color: text }]} numberOfLines={1}>
              {pdfName}
            </Text>
            <Text style={[styles.mediaSubtitle, { color: textSecondary }]}>{label}</Text>
          </View>
          {renderMediaActions(
            `pdf-${index}`,
            activeMode,
            typeof item.attachmentIndex === 'number'
              ? () => onRemoveAttachment(item.attachmentIndex as number)
              : undefined
          )}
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
          <FileIcon size={22} color={previewAccentIconColor} />
          <Text style={[styles.pdfLabel, { color: text }]} numberOfLines={1}>
            {pdfName}
          </Text>
          {activeSource.omitted ? (
            <Text style={[styles.pdfHint, { color: mutedForeground }]}>
              {activeMode === 'redacted' ? 'Redacted media omitted.' : 'Original media omitted.'}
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
              style={[
                styles.pdfOpenButton,
                {
                  backgroundColor: brandBlueStrong,
                },
              ]}
            >
              <Text style={styles.pdfOpenButtonText}>Open</Text>
            </TouchableOpacity>
          ) : activeSource.base64 ? (
            <Text style={[styles.pdfHint, { color: mutedForeground }]}>
              Inline PDF preview is not available on mobile.
            </Text>
          ) : (
            <Text style={[styles.pdfHint, { color: mutedForeground }]}>
              {activeMode === 'redacted' ? 'No redacted PDF available.' : 'No PDF available.'}
            </Text>
          )}
        </View>
      </View>
    );
  };

  return (
    <>
      <View style={styles.container}>
        <View style={styles.topRow}>
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              onHidePreview();
            }}
            disabled={isSending}
            style={[
              styles.hidePreviewPill,
              {
                backgroundColor: glassStrong,
                borderColor: glassBorder,
                opacity: isSending ? 0.5 : 1,
              },
            ]}
          >
            <Text style={[styles.hidePreviewText, { color: brandBlue }]}>Hide Preview</Text>
          </TouchableOpacity>
          {headerAccessory ? <View style={styles.headerAccessory}>{headerAccessory}</View> : null}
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
                  <ActivityIndicator size="small" color={previewAccentIconColor} />
                  <Text style={[styles.statusText, { color: textSecondary }]}>Building redacted preview...</Text>
                </View>
              ) : null}
              {errorMessage ? (
                <Text style={[styles.errorText, { color: destructive }]}>{errorMessage}</Text>
              ) : null}
            </View>
          )}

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

          <Textarea
            value={previewText}
            onChangeText={onTextChange}
            placeholder={isPreviewing ? 'Preparing preview...' : 'Preview will appear here'}
            placeholderTextColor={mutedForeground}
            minHeight={88}
            maxHeight={240}
            style={[
              styles.previewTextarea,
              {
                backgroundColor: glassStrong,
                color: text,
              },
            ]}
            editable={!isPreviewing && !isSending}
          />

          {redactionCounts.length > 0 ? (
            <View style={styles.chipsRow}>
              {redactionCounts.map((count) => (
                <View
                  key={count.entityType}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: glassStrong,
                      borderColor: glassBorder,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: text }]}>
                    {count.label} {count.count > 1 ? `(${count.count})` : ''}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={[styles.noDetectionsText, { color: textTertiary }]}>
              No redactions detected in this preview.
            </Text>
          )}

          <View style={styles.footerRow}>
            <Text style={[styles.footerHint, { color: textSecondary }]}>
              Editing preview text returns to the normal draft and requires a fresh preview.
            </Text>
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                onSend();
              }}
              disabled={isPreviewing || isSending || !preview}
              style={[
                styles.sendButton,
                {
                  backgroundColor:
                    isPreviewing || isSending || !preview ? surfaceSecondary : brandBlueStrong,
                  borderColor: border,
                },
              ]}
            >
              <Text style={styles.sendButtonText}>{ctaLabel}</Text>
              <ArrowUpIcon size={14} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <Modal
        visible={Boolean(zoomedImage)}
        transparent
        animationType="fade"
        onRequestClose={() => setZoomedImage(null)}
      >
        <Pressable style={styles.zoomOverlay} onPress={() => setZoomedImage(null)}>
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={styles.zoomCard}
          >
            {zoomedImage ? (
              <>
                <Text style={[styles.zoomTitle, { color: popover }]}>{zoomedImage.label}</Text>
                <Image source={{ uri: zoomedImage.uri }} style={styles.zoomImage} resizeMode="contain" />
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  hidePreviewPill: {
    minHeight: 28,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
    justifyContent: 'center',
  },
  hidePreviewText: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  headerAccessory: {
    flexShrink: 1,
  },
  previewBody: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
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
  mediaScroll: {
    maxHeight: 180,
  },
  mediaRow: {
    gap: 10,
  },
  mediaCard: {
    width: 160,
    borderRadius: 18,
    borderWidth: 1,
    padding: 10,
    gap: 10,
  },
  mediaHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  mediaTitle: {
    fontSize: 13,
    fontWeight: '700',
    maxWidth: 92,
  },
  mediaSubtitle: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },
  mediaActions: {
    flexDirection: 'row',
    gap: 6,
  },
  mediaActionButton: {
    width: 28,
    height: 28,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImageWrap: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  previewImage: {
    width: '100%',
    height: 96,
    borderRadius: 14,
  },
  mediaEmptyState: {
    minHeight: 96,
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
    minHeight: 96,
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
  previewTextarea: {
    borderWidth: 0,
    padding: 14,
    paddingTop: 14,
    fontSize: 14,
    lineHeight: 20,
    borderRadius: 18,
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
    paddingVertical: 7,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  noDetectionsText: {
    fontSize: 12,
    lineHeight: 17,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  footerHint: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  sendButton: {
    minHeight: 40,
    borderRadius: 14,
    paddingHorizontal: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sendButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  zoomOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  zoomCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 24,
    backgroundColor: '#111111',
    padding: 16,
    gap: 12,
  },
  zoomTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  zoomImage: {
    width: '100%',
    height: 360,
    borderRadius: 18,
  },
});
