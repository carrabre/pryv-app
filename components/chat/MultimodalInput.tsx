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
import { Button } from '@/components/ui/Button';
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
import { pickFiles, pickImages, pickVideos, takePhoto, type Attachment, type PickResult } from '@/utils/attachments';
import { hapticLight, hapticSuccess } from '@/utils/haptics';
import type { ChatStatus } from '@/hooks/useChat';
import { useSpeechToText } from '@/hooks/useSpeechToText';

export interface MultimodalInputProps {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: (attachments: Attachment[], webSearch: boolean) => void;
  onStop: () => void;
  status: ChatStatus;
  disabled?: boolean;
  sendDisabled?: boolean;
  onPressPiiSettings: () => void;
  piiEnabled: boolean;
  piiCount: number;
  piiDisabled?: boolean;
  piiLoading?: boolean;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  webSearchDisabled?: boolean;
  headerAccessory?: React.ReactNode;
  collapsed?: boolean;
}

export function MultimodalInput({
  value,
  onChangeText,
  onSubmit,
  onStop,
  status,
  disabled = false,
  sendDisabled = false,
  onPressPiiSettings,
  piiEnabled,
  piiCount,
  piiDisabled = false,
  piiLoading = false,
  webSearchEnabled,
  onToggleWebSearch,
  webSearchDisabled = false,
  headerAccessory,
  collapsed = false,
}: MultimodalInputProps) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isExpanded, setIsExpanded] = useState(!collapsed);

  const surfaceSecondary = useThemeColor({}, 'surfaceSecondary');
  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const brandGradientStart = useThemeColor({}, 'brandGradientStart');
  const brandGradientMid = useThemeColor({}, 'brandGradientMid');
  const brandGradientEnd = useThemeColor({}, 'brandGradientEnd');
  const glass = useThemeColor({}, 'glass');
  const glassStrong = useThemeColor({}, 'glassStrong');
  const glassBorder = useThemeColor({}, 'glassBorder');
  const text = useThemeColor({}, 'text');
  const textTertiary = useThemeColor({}, 'textTertiary');
  const mutedForeground = useThemeColor({}, 'mutedForeground');
  const popover = useThemeColor({}, 'popover');
  const popoverForeground = useThemeColor({}, 'popoverForeground');
  const [isVoiceTooltipVisible, setIsVoiceTooltipVisible] = useState(false);

  const isStreaming = status === 'streaming' || status === 'submitted';
  const hasVideoAttachments = attachments.some((attachment) => attachment.type === 'video');
  const hasDraft = value.trim().length > 0 || attachments.length > 0;
  const shouldRenderExpanded = isExpanded || !collapsed || hasDraft || isStreaming;
  const canSend = hasDraft && !disabled && !sendDisabled;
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
    if (hasDraft || isStreaming) {
      setIsExpanded(true);
      return;
    }
    setIsExpanded(false);
  }, [collapsed, hasDraft, isStreaming]);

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
        if (files.length === 0) return;

        console.log('📎 [INPUT] Files picked:', files.length);
        files.forEach((file, index) => {
          console.log(`📎 [INPUT] File ${index + 1}:`, {
            name: file.name,
            type: file.type,
            mimeType: file.mimeType,
            size: file.size,
            wasCompressed: file.wasCompressed,
            originalSize: file.originalSize,
            dataUrlLength: file.dataUrl?.length || 0,
          });

          if (file.type === 'image') {
            console.log(`🖼️ [INPUT] Image ${index + 1} details:`, {
              name: file.name,
              mimeType: file.mimeType,
              dataUrlHeader: file.dataUrl?.split(',')[0],
              base64DataLength: file.dataUrl?.split(',')[1]?.length || 0,
            });
          }
        });

        setAttachments((prev) => [...prev, ...files]);
        hapticSuccess();
        Toast.show({
          type: 'success',
          text1: `Added ${files.length} file${files.length > 1 ? 's' : ''}`,
        });

        if (warnings?.length) {
          const skipped = warnings.some((w) => w.toLowerCase().includes('skipped'));
          // Keep this concise to avoid toast spam; details are already in console.
          Toast.show({
            type: skipped ? 'error' : 'info',
            text1: skipped ? 'Some files were skipped' : warnings.length === 1 ? 'Attachment adjusted' : 'Attachments adjusted',
            text2: warnings[0],
          });
          console.log('ℹ️ [INPUT] Attachment warnings:', warnings);
        }
      };

      if (Platform.OS === 'ios') {
        const selection = await new Promise<'camera' | 'photos' | 'videos' | 'files' | null>((resolve) => {
          ActionSheetIOS.showActionSheetWithOptions(
            {
              options: ['Cancel', 'Take Photo', 'Photo Library', 'Video Library', 'Files'],
              cancelButtonIndex: 0,
            },
            (buttonIndex) => {
              if (buttonIndex === 1) {
                resolve('camera');
              } else if (buttonIndex === 2) {
                resolve('photos');
              } else if (buttonIndex === 3) {
                resolve('videos');
              } else if (buttonIndex === 4) {
                resolve('files');
              } else {
                resolve(null);
              }
            },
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
              : selection === 'videos'
                ? pickVideos
                : pickFiles
        );
        return;
      }

      await pickAndHandle(pickFiles);
    } catch (error) {
      console.error('❌ [INPUT] Error picking files:', error);
      Toast.show({
        type: 'error',
        text1: 'Failed to pick files',
        text2: String(error),
      });
    }
  };

  const handleRemoveAttachment = (index: number) => {
    hapticLight();
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = () => {
    if (!canSend || isStreaming) return;

    console.log('📤 [INPUT] Submitting message with:', {
      hasText: value.trim().length > 0,
      textLength: value.trim().length,
      attachmentCount: attachments.length,
      webSearchEnabled,
    });

    if (webSearchEnabled) {
      console.log('🌐 [INPUT] Web search toggle is ON - backend will search the web');
    }
    
    if (attachments.length > 0) {
      console.log('📎 [INPUT] Submitting with attachments:');
      attachments.forEach((attachment, index) => {
        console.log(`  📎 ${index + 1}. ${attachment.name} (${attachment.type})`);
      });
    }
    
    onSubmit(attachments, webSearchEnabled);
    setAttachments([]);
    if (collapsed) {
      setIsExpanded(false);
    }
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={[brandGradientStart, brandGradientMid, brandGradientEnd]}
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
          <>
            <View style={styles.shellTopRow}>
              <TouchableOpacity
                onPress={() => {
                  if (piiDisabled || isStreaming || hasVideoAttachments) {
                    return;
                  }
                  hapticLight();
                  onPressPiiSettings();
                }}
                disabled={piiDisabled || isStreaming || hasVideoAttachments}
                style={[
                  styles.previewPill,
                  {
                    backgroundColor: glassStrong,
                    borderColor: glassBorder,
                    opacity: piiDisabled || isStreaming || hasVideoAttachments ? 0.5 : 1,
                  },
                ]}
              >
                <EyeIcon size={14} color={brandBlue} />
                <Text style={[styles.previewPillText, { color: brandBlue }]}>
                  {piiEnabled ? 'Show Preview' : 'Review Privacy'}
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
              {attachments.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.attachmentsScroll}
                >
                  <View style={styles.attachmentsContainer}>
                    {attachments.map((attachment, index) => (
                      <View key={index} style={styles.attachmentItem}>
                        {attachment.type === 'image' ? (
                          <Image
                            source={{ uri: attachment.dataUrl as string }}
                            style={styles.attachmentImage}
                            resizeMode="cover"
                          />
                        ) : (
                          <View style={[styles.attachmentPdf, { backgroundColor: glassStrong }]}>
                            <Text style={[styles.attachmentPdfText, { color: text }]} numberOfLines={1}>
                              {attachment.type === 'video' ? 'VIDEO' : 'PDF'} {attachment.name}
                            </Text>
                          </View>
                        )}
                        <TouchableOpacity
                          onPress={() => handleRemoveAttachment(index)}
                          style={styles.removeButton}
                        >
                          <XCircleIcon size={20} color="#FFFFFF" />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                </ScrollView>
              )}

              <Textarea
                value={value}
                onChangeText={onChangeText}
                placeholder="What do you want to know?"
                placeholderTextColor={mutedForeground}
                minHeight={72}
                maxHeight={240}
                style={[
                  styles.textarea,
                  { backgroundColor: 'transparent' },
                ]}
                editable={!disabled && !isStreaming}
              />

              <View style={styles.actionsRow}>
                <View style={styles.leftActions}>
                  <TouchableOpacity
                    onPress={handlePickAttachments}
                    disabled={disabled || isStreaming}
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
                      color={attachments.length > 0 ? '#FFFFFF' : mutedForeground}
                    />
                    {attachments.length > 0 && (
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{attachments.length}</Text>
                      </View>
                    )}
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
                        <ActivityIndicator size="small" color={mutedForeground} />
                      ) : (
                        <MicIcon size={16} color={mutedForeground} />
                      )}
                    </Pressable>
                    {Platform.OS === 'web' && isVoiceTooltipVisible && (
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
                    )}
                  </View>

                  <PiiToggleButton
                    onPress={onPressPiiSettings}
                    isEnabled={piiEnabled}
                    enabledCount={piiCount}
                    disabled={disabled || isStreaming || piiDisabled || hasVideoAttachments}
                    isLoading={piiLoading}
                  />

                  <TouchableOpacity
                    onPress={() => {
                      if (disabled || isStreaming || webSearchDisabled) return;
                      hapticLight();
                      onToggleWebSearch();
                    }}
                    disabled={disabled || isStreaming || webSearchDisabled}
                    style={[
                      styles.actionButton,
                      {
                        backgroundColor: webSearchEnabled ? brandBlue : glassStrong,
                        borderColor: glassBorder,
                        opacity: disabled || isStreaming || webSearchDisabled ? 0.5 : 1,
                      },
                    ]}
                  >
                    <GlobeIcon
                      size={16}
                      color={webSearchEnabled ? '#FFFFFF' : mutedForeground}
                    />
                  </TouchableOpacity>
                </View>

                <View style={styles.rightActions}>
                  {isStreaming ? (
                    <Button
                      onPress={onStop}
                      variant="default"
                      size="icon"
                      style={styles.sendButton}
                    >
                      <StopIcon size={14} color="#FFFFFF" />
                    </Button>
                  ) : (
                    <Button
                      onPress={handleSubmit}
                      variant="default"
                      size="icon"
                      haptic="none"
                      disabled={!canSend}
                      style={[
                        styles.sendButton,
                        !canSend && { backgroundColor: surfaceSecondary },
                      ]}
                    >
                      <ArrowUpIcon size={14} color="#FFFFFF" />
                    </Button>
                  )}
                </View>
              </View>
            </View>
          </>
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
              <Button
                onPress={handleSubmit}
                variant="default"
                size="icon"
                haptic="none"
                disabled={!canSend}
                style={[
                  styles.sendButton,
                  !canSend && { backgroundColor: surfaceSecondary },
                ]}
              >
                <ArrowUpIcon size={14} color="#FFFFFF" />
              </Button>
            </View>
          </TouchableOpacity>
        )}
      </LinearGradient>

      {(isRecordingAudio || isLoadingModel || isTranscribingAudio) && (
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
      )}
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
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
  },
  speechStatus: {
    fontSize: 12,
    marginTop: -2,
    paddingHorizontal: 8,
  },
});
