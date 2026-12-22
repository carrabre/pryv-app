/**
 * Multimodal Input Component
 * Chat input with file attachments, web search, and model selection
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Image,
  Text,
  ScrollView,
  Platform,
  ActionSheetIOS,
  ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Toast from 'react-native-toast-message';

import { useThemeColor } from '@/hooks/useThemeColor';
import { Textarea } from '@/components/ui/Textarea';
import {
  ArrowUpIcon,
  StopIcon,
  MicIcon,
  PaperclipIcon,
  XCircleIcon,
  GlobeIcon,
  EyeIcon,
} from '@/components/icons';
import { PiiToggleButton } from '@/components/chat/PiiToggleButton';
import { PryvBrandBall } from '@/components/chat/PryvBrandBall';
import { PiiInlinePreview } from '@/components/chat/PiiInlinePreview';
import type { Gpt54ReasoningEffort } from '@/lib/ai/reasoning';
import { pickFiles, pickImages, takePhoto, type Attachment, type PickResult } from '@/utils/attachments';
import { hapticLight, hapticSuccess } from '@/utils/haptics';
import { BRAND_GRADIENT_LOCATIONS, buildBrandGradientColors } from '@/utils/gradients';
import type { ChatStatus } from '@/hooks/useChat';
import { useSpeechToText } from '@/hooks/useSpeechToText';
import type { PiiPreviewKnobs, PiiPreviewResponse, PromptRequestBase } from '@/lib/pii/types';
import type { PiiSettings } from '@/constants/pii';
import type { ModelId } from '@/constants/models';

export interface MultimodalPreviewState {
  preview: PiiPreviewResponse | null;
  draftReq: PromptRequestBase | null;
  isPreviewing: boolean;
  isSending: boolean;
  errorMessage?: string | null;
}

export interface MultimodalInputProps {
  value: string;
  attachments: Attachment[];
  previewState?: MultimodalPreviewState | null;
  onChangeText: (text: string) => void;
  onAddAttachments: (attachments: Attachment[]) => void;
  onRemoveAttachment: (index: number) => void;
  onSubmit: () => void;
  onSteer?: () => void;
  hasQueuedPrompt?: boolean;
  onStop: () => void | Promise<void>;
  onRequestPreview: () => void;
  onHidePreview: (draftText: string) => void;
  onPreviewRepreview: (args: {
    nextDraftText: string;
    nextSettings: PiiSettings;
    nextKnobs: PiiPreviewKnobs;
    nextModelId: ModelId;
    nextReasoningEffort: Gpt54ReasoningEffort;
  }) => void;
  onPreviewSend: () => void;
  status: ChatStatus;
  disabled?: boolean;
  sendDisabled?: boolean;
  onPressPiiSettings: () => void;
  piiEnabled: boolean;
  piiCount: number;
  piiDisabled?: boolean;
  piiLoading?: boolean;
  selectedModel: ModelId;
  disabledModels?: ModelId[];
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  webSearchDisabled?: boolean;
  headerAccessory?: React.ReactNode;
  collapsed?: boolean;
}

interface ComposerCornerButtonProps {
  disabled?: boolean;
  onPress?: () => void;
  icon: React.ReactNode;
  active?: boolean;
}

function ComposerCornerButton({
  disabled = false,
  onPress,
  icon,
  active = false,
}: ComposerCornerButtonProps) {
  const glass = useThemeColor({}, 'glass');
  const glassBorder = useThemeColor({}, 'glassBorder');
  const brandGradientStart = useThemeColor({}, 'brandGradientStart');
  const brandGradientMid = useThemeColor({}, 'brandGradientMid');
  const brandGradientEnd = useThemeColor({}, 'brandGradientEnd');
  const brandGradientColors = buildBrandGradientColors(
    brandGradientStart,
    brandGradientMid,
    brandGradientEnd
  );

  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.composerCornerButton,
        {
          backgroundColor: active && !disabled ? 'transparent' : glass,
          borderColor: glassBorder,
          opacity: disabled ? 0.54 : 1,
        },
        pressed && !disabled ? styles.composerCornerButtonPressed : null,
      ]}
    >
      {active && !disabled ? (
        <LinearGradient
          colors={brandGradientColors}
          locations={BRAND_GRADIENT_LOCATIONS}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={styles.composerCornerButtonFill}
        />
      ) : null}
      <View style={styles.composerCornerButtonIcon}>{icon}</View>
    </Pressable>
  );
}

export function MultimodalInput({
  value,
  attachments,
  previewState = null,
  onChangeText,
  onAddAttachments,
  onRemoveAttachment,
  onSubmit,
  onSteer,
  hasQueuedPrompt = false,
  onStop,
  onRequestPreview,
  onHidePreview,
  onPreviewRepreview,
  onPreviewSend,
  status,
  disabled = false,
  sendDisabled = false,
  onPressPiiSettings,
  piiEnabled,
  piiCount,
  piiDisabled = false,
  piiLoading = false,
  selectedModel,
  disabledModels,
  webSearchEnabled,
  onToggleWebSearch,
  webSearchDisabled = false,
  headerAccessory,
  collapsed = false,
}: MultimodalInputProps) {
  const [isExpanded, setIsExpanded] = useState(!collapsed);

  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const previewPillTextColor = useThemeColor({ light: brandBlue, dark: '#FFFFFF' }, 'text');
  const brandGradientStart = useThemeColor({}, 'brandGradientStart');
  const brandGradientMid = useThemeColor({}, 'brandGradientMid');
  const brandGradientEnd = useThemeColor({}, 'brandGradientEnd');
  const brandGradientColors = buildBrandGradientColors(
    brandGradientStart,
    brandGradientMid,
    brandGradientEnd
  );
  const glass = useThemeColor({}, 'glass');
  const glassStrong = useThemeColor({}, 'glassStrong');
  const glassBorder = useThemeColor({}, 'glassBorder');
  const text = useThemeColor({}, 'text');
  const textTertiary = useThemeColor({}, 'textTertiary');
  const mutedForeground = useThemeColor({}, 'mutedForeground');
  const composerIconColor = useThemeColor({ light: mutedForeground, dark: '#FFFFFF' }, 'iconStrong');
  const composerPlaceholderColor = useThemeColor(
    { light: mutedForeground, dark: '#FFFFFF' },
    'text'
  );
  const popover = useThemeColor({}, 'popover');
  const popoverForeground = useThemeColor({}, 'popoverForeground');
  const [isVoiceTooltipVisible, setIsVoiceTooltipVisible] = useState(false);

  const isStreaming = status === 'streaming' || status === 'submitted';
  const hasVideoAttachments = attachments.some((attachment) => attachment.type === 'video');
  const hasDraft = value.trim().length > 0 || attachments.length > 0;
  const shouldRenderExpanded =
    isExpanded || !collapsed || hasDraft || isStreaming || Boolean(previewState);
  const canSend = hasDraft && !disabled && !sendDisabled && !hasVideoAttachments;

  const handleTranscription = useCallback(
    (transcribedText: string) => {
      const trimmed = transcribedText.trim();
      if (!trimmed) {
        Toast.show({
          type: 'info',
          text1: 'No speech detected',
        });
        return;
      }

      const nextValue = value.trim().length > 0 ? `${value.trimEnd()} ${trimmed}` : trimmed;
      onChangeText(nextValue);
      Toast.show({
        type: 'success',
        text1: 'Transcription added',
      });
    },
    [onChangeText, value]
  );

  const {
    status: speechStatus,
    error: speechError,
    modelDownloadProgress,
    startRecording,
    stopRecording,
  } = useSpeechToText({ onTranscription: handleTranscription });
  const isRecordingAudio = speechStatus === 'recording';
  const isLoadingModel = speechStatus === 'loading';
  const isTranscribingAudio = speechStatus === 'transcribing';
  const voiceButtonDisabled = disabled || isStreaming || isLoadingModel || isTranscribingAudio;
  const modelDownloadPercent =
    modelDownloadProgress?.progress !== null && modelDownloadProgress?.progress !== undefined
      ? Math.round(modelDownloadProgress.progress * 100)
      : null;

  useEffect(() => {
    if (!speechError) {
      return;
    }
    Toast.show({
      type: 'error',
      text1: 'Transcription failed',
      text2: speechError,
    });
  }, [speechError]);

  useEffect(() => {
    if (!collapsed) {
      setIsExpanded(true);
      return;
    }
    if (hasDraft || isStreaming || previewState) {
      setIsExpanded(true);
      return;
    }
    setIsExpanded(false);
  }, [collapsed, hasDraft, isStreaming, previewState]);

  const handleVoiceInput = useCallback(async () => {
    if (voiceButtonDisabled && !isRecordingAudio) {
      return;
    }
    try {
      hapticLight();
      if (isRecordingAudio) {
        await stopRecording();
        return;
      }
      await startRecording();
    } catch (error) {
      Toast.show({
        type: 'error',
        text1: 'Unable to access microphone',
        text2: String(error),
      });
    }
  }, [isRecordingAudio, startRecording, stopRecording, voiceButtonDisabled]);

  const handlePickAttachments = async () => {
    try {
      hapticLight();

      const pickAndHandle = async (picker: () => Promise<PickResult>) => {
        const { attachments: files, warnings } = await picker();
        if (files.length > 0) {
          onAddAttachments(files);
          hapticSuccess();
          Toast.show({
            type: 'success',
            text1: `Added ${files.length} file${files.length > 1 ? 's' : ''}`,
          });
        }

        if (warnings?.length) {
          const skipped = warnings.some((warning) => warning.toLowerCase().includes('skipped'));
          Toast.show({
            type: skipped ? 'error' : 'info',
            text1: skipped
              ? 'Some files were skipped'
              : warnings.length === 1
              ? 'Attachment adjusted'
              : 'Attachments adjusted',
            text2: warnings[0],
          });
        }
      };

      if (Platform.OS === 'ios') {
        const selection = await new Promise<'camera' | 'photos' | 'files' | null>((resolve) => {
          ActionSheetIOS.showActionSheetWithOptions(
            {
              options: ['Cancel', 'Take Photo', 'Photo Library', 'Files'],
              cancelButtonIndex: 0,
            },
            (buttonIndex) => {
              if (buttonIndex === 1) {
                resolve('camera');
              } else if (buttonIndex === 2) {
                resolve('photos');
              } else if (buttonIndex === 3) {
                resolve('files');
              } else {
                resolve(null);
              }
            }
          );
        });

        if (!selection) {
          return;
        }

        await pickAndHandle(
          selection === 'camera'
            ? takePhoto
            : selection === 'photos'
            ? pickImages
            : pickFiles
        );
        return;
      }

      await pickAndHandle(pickFiles);
    } catch (error) {
      Toast.show({
        type: 'error',
        text1: 'Failed to pick files',
        text2: String(error),
      });
    }
  };

  const handleSubmit = () => {
    if (!canSend) return;


    if (webSearchEnabled) {
    }

    if (attachments.length > 0) {
      attachments.forEach((attachment, index) => {
      });
    }

    onSubmit();
  };

  const handleSteer = () => {
    if (!canSend || !onSteer) return;
    onSteer();
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={brandGradientColors}
        locations={BRAND_GRADIENT_LOCATIONS}
        start={{ x: 0, y: 0.35 }}
        end={{ x: 1, y: 0.7 }}
        style={[
          styles.shell,
          {
            borderColor: glassBorder,
          },
        ]}
      >
        {shouldRenderExpanded ? (
          previewState ? (
            <PiiInlinePreview
              preview={previewState.preview}
              draftReq={previewState.draftReq}
              draftText={value}
              attachments={attachments}
              selectedModel={selectedModel}
              disabledModels={disabledModels}
              isPreviewing={previewState.isPreviewing}
              isSending={previewState.isSending}
              errorMessage={previewState.errorMessage}
              onClose={onHidePreview}
              onRepreview={onPreviewRepreview}
              onSend={onPreviewSend}
            />
          ) : (
            <>
              {hasDraft && !isStreaming ? (
                <Text style={[styles.previewPillText, { color: text }]}>
                  Pryv receives the original draft for redaction. Review it before sending to the model.
                </Text>
              ) : null}
              <View style={styles.shellTopRow}>
                <TouchableOpacity
                  testID="show-preview-button"
                  onPress={() => {
                    if (piiDisabled || isStreaming || disabled || hasVideoAttachments) {
                      return;
                    }
                    hapticLight();
                    if (!hasDraft) {
                      Toast.show({
                        type: 'info',
                        text1: 'Add a question or a file before previewing.',
                      });
                      return;
                    }
                    onRequestPreview();
                  }}
                  disabled={piiDisabled || isStreaming || disabled || hasVideoAttachments}
                  style={[
                    styles.previewPill,
                    {
                      backgroundColor: glassStrong,
                      borderColor: glassBorder,
                      opacity: piiDisabled || isStreaming || disabled || hasVideoAttachments ? 0.5 : 1,
                    },
                  ]}
                >
                  <EyeIcon size={14} color={previewPillTextColor} />
                  <Text style={[styles.previewPillText, { color: previewPillTextColor }]}>
                    Show Preview
                  </Text>
                </TouchableOpacity>
                {headerAccessory ? <View style={styles.headerAccessory}>{headerAccessory}</View> : null}
              </View>
              <View
                style={[
                  styles.inputContainer,
                  {
                    backgroundColor: glass,
                    borderColor: glassBorder,
                  },
                ]}
              >
                {attachments.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.attachmentsScroll}
                  >
                    <View style={styles.attachmentsContainer}>
                      {attachments.map((attachment, index) => (
                        <View key={`${attachment.name}-${index}`} style={styles.attachmentItem}>
                          {attachment.type === 'image' ? (
                            <Image
                              source={{ uri: attachment.dataUrl as string }}
                              style={styles.attachmentImage}
                              resizeMode="cover"
                            />
                          ) : (
                            <View style={[styles.attachmentPdf, { backgroundColor: glassStrong }]}>
                              <Text style={[styles.attachmentPdfText, { color: text }]} numberOfLines={1}>
                                {attachment.type === 'video'
                                  ? 'VIDEO'
                                  : attachment.type === 'csv'
                                  ? 'CSV'
                                  : 'PDF'}{' '}
                                {attachment.name}
                              </Text>
                            </View>
                          )}
                          <TouchableOpacity
                            onPress={() => {
                              hapticLight();
                              onRemoveAttachment(index);
                            }}
                            style={styles.removeButton}
                          >
                            <XCircleIcon size={20} color="#FFFFFF" />
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  </ScrollView>
                ) : null}

                {hasVideoAttachments ? (
                  <Text style={{ color: text }}>Video redaction is unavailable. Remove the video to send.</Text>
                ) : null}
                <Textarea
                  value={value}
                  onChangeText={onChangeText}
                  placeholder={
                    isStreaming
                      ? 'Queue a follow-up or steer this reply...'
                      : 'What do you want to know?'
                  }
                  placeholderTextColor={composerPlaceholderColor}
                  minHeight={72}
                  maxHeight={240}
                  style={[
                    styles.textarea,
                    { backgroundColor: 'transparent' },
                  ]}
                  editable={!disabled}
                />

                <View style={styles.actionsRow}>
                  <View style={styles.leftActions}>
                    <TouchableOpacity
                      onPress={handlePickAttachments}
                      disabled={disabled}
                      style={[
                        styles.actionButton,
                        {
                          backgroundColor: attachments.length > 0 ? brandBlue : glassStrong,
                          borderColor: glassBorder,
                        },
                      ]}
                    >
                      <PaperclipIcon
                        size={16}
                        color={attachments.length > 0 ? '#FFFFFF' : composerIconColor}
                      />
                      {attachments.length > 0 ? (
                        <View style={styles.badge}>
                          <Text style={styles.badgeText}>{attachments.length}</Text>
                        </View>
                      ) : null}
                    </TouchableOpacity>

                    <View style={styles.voiceActionWrap}>
                      <Pressable
                        onPress={handleVoiceInput}
                        accessibilityRole="button"
                        accessibilityLabel="Voice transcription"
                        accessibilityHint="Uses a local speech model running in this app."
                        accessibilityState={{ disabled: voiceButtonDisabled }}
                        onHoverIn={() => {
                          if (Platform.OS === 'web') {
                            setIsVoiceTooltipVisible(true);
                          }
                        }}
                        onHoverOut={() => {
                          if (Platform.OS === 'web') {
                            setIsVoiceTooltipVisible(false);
                          }
                        }}
                        onFocus={() => {
                          if (Platform.OS === 'web') {
                            setIsVoiceTooltipVisible(true);
                          }
                        }}
                        onBlur={() => {
                          if (Platform.OS === 'web') {
                            setIsVoiceTooltipVisible(false);
                          }
                        }}
                        style={({ pressed }) => [
                          styles.actionButton,
                          {
                            backgroundColor: isRecordingAudio ? brandBlue : glassStrong,
                            borderColor: glassBorder,
                            opacity: voiceButtonDisabled ? 0.5 : 1,
                          },
                          pressed && !voiceButtonDisabled ? styles.actionButtonPressed : null,
                        ]}
                      >
                        {isRecordingAudio ? (
                          <StopIcon size={14} color="#FFFFFF" />
                        ) : isLoadingModel ? (
                          <ActivityIndicator size="small" color={composerIconColor} />
                        ) : (
                          <MicIcon size={16} color={composerIconColor} />
                        )}
                      </Pressable>
                      {Platform.OS === 'web' && isVoiceTooltipVisible ? (
                        <View
                          style={[
                            styles.voiceTooltip,
                            {
                              backgroundColor: popoverForeground,
                              borderColor: border,
                            },
                          ]}
                        >
                          <Text style={[styles.voiceTooltipText, { color: popover }]}>
                            Voice transcription uses a local model running in your app.
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <PiiToggleButton
                      onPress={onPressPiiSettings}
                      isEnabled={piiEnabled}
                      enabledCount={piiCount}
                      disabled={disabled || piiDisabled}
                      isLoading={piiLoading}
                    />

                    <TouchableOpacity
                      onPress={() => {
                        if (disabled || webSearchDisabled) return;
                        hapticLight();
                        onToggleWebSearch();
                      }}
                      disabled={disabled || webSearchDisabled}
                      style={[
                        styles.actionButton,
                        {
                          backgroundColor: webSearchEnabled ? brandBlue : glassStrong,
                          borderColor: glassBorder,
                          opacity: disabled || webSearchDisabled ? 0.5 : 1,
                        },
                      ]}
                    >
                      <GlobeIcon
                        size={16}
                        color={webSearchEnabled ? '#FFFFFF' : composerIconColor}
                      />
                    </TouchableOpacity>
                  </View>

                  <View style={styles.rightActions}>
                    {isStreaming && !hasDraft ? (
                      <ComposerCornerButton
                        onPress={() => {
                          void onStop();
                        }}
                        active
                        icon={<StopIcon size={14} color="#FFFFFF" />}
                      />
                    ) : isStreaming ? (
                      <View style={styles.streamingActionGroup}>
                        {onSteer ? (
                          <TouchableOpacity
                            onPress={handleSteer}
                            style={[styles.steerButton, { borderColor: glassBorder, backgroundColor: glassStrong }]}
                          >
                            <Text style={[styles.steerButtonText, { color: text }]}>Steer</Text>
                          </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity
                          onPress={handleSubmit}
                          disabled={!canSend}
                          style={[
                            styles.queueButton,
                            {
                              borderColor: glassBorder,
                              backgroundColor: canSend ? brandBlue : glassStrong,
                              opacity: canSend ? 1 : 0.5,
                            },
                          ]}
                        >
                          <Text style={styles.queueButtonText}>
                            {hasQueuedPrompt ? 'Replace Queue' : 'Queue'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <ComposerCornerButton
                        onPress={handleSubmit}
                        disabled={!canSend}
                        active={canSend}
                        icon={
                          <ArrowUpIcon
                            size={17}
                            color={canSend ? '#FFFFFF' : composerIconColor}
                          />
                        }
                      />
                    )}
                  </View>
                </View>
              </View>
            </>
          )
        ) : (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => setIsExpanded(true)}
            style={[
              styles.collapsedRow,
              {
                backgroundColor: glass,
                borderColor: glassBorder,
              },
            ]}
          >
            <View style={styles.collapsedIdentity}>
              <PryvBrandBall size={40} glow={false} />
              <Text style={[styles.collapsedPlaceholder, { color: textTertiary }]}>
                Ask Pryv...
              </Text>
            </View>
            <View style={styles.rightActions}>
              <ComposerCornerButton
                onPress={handleSubmit}
                disabled={!canSend}
                active={canSend}
                icon={
                  <ArrowUpIcon
                    size={17}
                    color={canSend ? '#FFFFFF' : composerIconColor}
                  />
                }
              />
            </View>
          </TouchableOpacity>
        )}
      </LinearGradient>

      {(isRecordingAudio || isLoadingModel || isTranscribingAudio) ? (
        <Text style={[styles.speechStatus, { color: mutedForeground }]}>
          {isRecordingAudio
            ? 'Recording... tap again to transcribe'
            : isLoadingModel
            ? modelDownloadPercent !== null
              ? `Downloading speech model... ${modelDownloadPercent}%`
              : modelDownloadProgress
              ? 'Downloading speech model...'
              : 'Preparing speech model...'
            : 'Transcribing audio...'}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  shell: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 8,
    gap: 8,
  },
  shellTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  previewPill: {
    minHeight: 28,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewPillText: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  headerAccessory: {
    flexShrink: 1,
  },
  inputContainer: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
  },
  collapsedRow: {
    minHeight: 60,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  collapsedIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  collapsedPlaceholder: {
    fontSize: 15,
    fontWeight: '500',
    letterSpacing: -0.3,
  },
  textarea: {
    borderWidth: 0,
    padding: 0,
    paddingTop: 4,
    fontSize: 14,
    lineHeight: 18,
  },
  attachmentsScroll: {
    maxHeight: 100,
  },
  attachmentsContainer: {
    flexDirection: 'row',
    gap: 8,
  },
  attachmentItem: {
    position: 'relative',
  },
  attachmentImage: {
    width: 80,
    height: 80,
    borderRadius: 16,
  },
  attachmentPdf: {
    width: 120,
    height: 80,
    borderRadius: 16,
    padding: 8,
    justifyContent: 'center',
  },
  attachmentPdfText: {
    fontSize: 12,
    fontWeight: '500',
  },
  removeButton: {
    position: 'absolute',
    top: -8,
    right: -8,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    borderRadius: 10,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  leftActions: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  rightActions: {
    flexDirection: 'row',
    gap: 8,
    marginLeft: 12,
  },
  streamingActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionButton: {
    width: 40,
    height: 40,
    borderRadius: 12.5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  actionButtonPressed: {
    transform: [{ scale: 0.97 }],
  },
  voiceActionWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceTooltip: {
    position: 'absolute',
    left: 52,
    top: 4,
    maxWidth: 220,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 6,
    zIndex: 10,
  },
  voiceTooltipText: {
    fontSize: 12,
    lineHeight: 16,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#000000',
  },
  steerButton: {
    minHeight: 40,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  steerButtonText: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  queueButton: {
    minHeight: 40,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  queueButtonText: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
    color: '#FFFFFF',
  },
  composerCornerButton: {
    width: 40,
    height: 40,
    borderRadius: 12.9,
    borderWidth: 0.8,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  composerCornerButtonPressed: {
    transform: [{ scale: 0.97 }],
  },
  composerCornerButtonFill: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 12.9,
  },
  composerCornerButtonIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  speechStatus: {
    fontSize: 12,
    marginTop: -2,
    paddingHorizontal: 8,
  },
});
