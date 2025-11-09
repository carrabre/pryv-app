/**
 * Multimodal Input Component
 * Chat input with file attachments, web search, and model selection
 */

import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Image,
  Text,
  ScrollView,
} from 'react-native';
import Toast from 'react-native-toast-message';
import { useThemeColor } from '@/hooks/useThemeColor';
import { Textarea } from '@/components/ui/Textarea';
import { Button } from '@/components/ui/Button';
import {
  ArrowUpIcon,
  StopIcon,
  PaperclipIcon,
  XCircleIcon,
  GlobeIcon,
} from '@/components/icons';
import { pickFiles, type Attachment } from '@/utils/attachments';
import { hapticLight, hapticSuccess } from '@/utils/haptics';
import type { ChatStatus } from '@/hooks/useChat';

export interface MultimodalInputProps {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: (attachments: Attachment[], webSearch: boolean) => void;
  onStop: () => void;
  status: ChatStatus;
  disabled?: boolean;
}

export function MultimodalInput({
  value,
  onChangeText,
  onSubmit,
  onStop,
  status,
  disabled = false,
}: MultimodalInputProps) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [webSearch, setWebSearch] = useState(false);

  const background = useThemeColor({}, 'background');
  const muted = useThemeColor({}, 'muted');
  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const mutedForeground = useThemeColor({}, 'mutedForeground');

  const isStreaming = status === 'streaming' || status === 'submitted';
  const canSend = (value.trim().length > 0 || attachments.length > 0) && !disabled;

  const handlePickFiles = async () => {
    try {
      hapticLight();
      const files = await pickFiles();
      if (files.length > 0) {
        console.log('📎 [INPUT] Files picked:', files.length);
        files.forEach((file, index) => {
          console.log(`📎 [INPUT] File ${index + 1}:`, {
            name: file.name,
            type: file.type,
            mimeType: file.mimeType,
            size: file.size,
            dataUrlLength: file.dataUrl?.length || 0,
          });
          
          // For images, log additional details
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
      }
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
      webSearchEnabled: webSearch,
    });
    
    if (webSearch) {
      console.log('🌐 [INPUT] Web search toggle is ON - backend will search the web');
    }
    
    if (attachments.length > 0) {
      console.log('📎 [INPUT] Submitting with attachments:');
      attachments.forEach((attachment, index) => {
        console.log(`  📎 ${index + 1}. ${attachment.name} (${attachment.type})`);
      });
    }
    
    hapticLight();
    onSubmit(attachments, webSearch);
    setAttachments([]);
  };

  return (
    <View style={styles.container}>
      {/* Input container */}
      <View
        style={[
          styles.inputContainer,
          {
            backgroundColor: muted,
            borderColor: border,
          },
        ]}
      >
        {/* Attachments preview */}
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
                      source={{ uri: attachment.dataUrl }}
                      style={styles.attachmentImage}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.attachmentPdf}>
                      <Text style={styles.attachmentPdfText} numberOfLines={1}>
                        📄 {attachment.name}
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

        {/* Textarea */}
        <Textarea
          value={value}
          onChangeText={onChangeText}
          placeholder="Message..."
          placeholderTextColor={mutedForeground}
          minHeight={100}
          maxHeight={300}
          style={[
            styles.textarea,
            { backgroundColor: muted },
          ]}
          editable={!disabled && !isStreaming}
        />
      </View>

      {/* Action buttons */}
      <View style={styles.actionsRow}>
        <View style={styles.leftActions}>
          {/* Attachment button */}
          <TouchableOpacity
            onPress={handlePickFiles}
            disabled={disabled || isStreaming}
            style={[
              styles.actionButton,
              {
                backgroundColor: attachments.length > 0 ? brandBlue : background,
                borderColor: border,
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

          {/* Web search toggle */}
          <TouchableOpacity
            onPress={() => setWebSearch(!webSearch)}
            disabled={disabled || isStreaming}
            style={[
              styles.actionButton,
              {
                backgroundColor: webSearch ? brandBlue : background,
                borderColor: border,
              },
            ]}
          >
            <GlobeIcon
              size={16}
              color={webSearch ? '#FFFFFF' : mutedForeground}
            />
          </TouchableOpacity>
        </View>

        {/* Send/Stop button */}
        <View style={styles.rightActions}>
          {isStreaming ? (
            <Button
              onPress={onStop}
              variant="default"
              size="icon"
              style={[styles.sendButton, { backgroundColor: brandBlue }]}
            >
              <StopIcon size={14} color="#FFFFFF" />
            </Button>
          ) : (
            <Button
              onPress={handleSubmit}
              variant="default"
              size="icon"
              disabled={!canSend}
              style={[
                styles.sendButton,
                { backgroundColor: canSend ? brandBlue : muted },
              ]}
            >
              <ArrowUpIcon size={14} color="#FFFFFF" />
            </Button>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  inputContainer: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  textarea: {
    borderWidth: 0,
    padding: 0,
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
    borderRadius: 8,
  },
  attachmentPdf: {
    width: 120,
    height: 80,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
    padding: 8,
    justifyContent: 'center',
  },
  attachmentPdfText: {
    fontSize: 12,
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
    alignItems: 'center',
  },
  leftActions: {
    flexDirection: 'row',
    gap: 8,
  },
  rightActions: {
    flexDirection: 'row',
    gap: 8,
  },
  actionButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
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
    width: 48,
    height: 48,
    borderRadius: 12,
  },
});

