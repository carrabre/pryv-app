/**
 * Message Component
 * Renders user and assistant chat messages
 */

import React from 'react';
import { View, Text, StyleSheet, Image, Linking, Alert } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { ChatMessage, StreamData } from '@/hooks/useChat';

export interface MessageProps {
  message?: ChatMessage;
  dataStream?: StreamData | null;
  isLoading?: boolean;
}

// URL regex pattern that matches http(s) URLs including Twitter/X links
const URL_REGEX = /(https?:\/\/[^\s]+)/g;

interface TextPart {
  text: string;
  isUrl: boolean;
}

function parseTextWithUrls(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let lastIndex = 0;
  let match;

  const regex = new RegExp(URL_REGEX);
  
  while ((match = regex.exec(text)) !== null) {
    // Add text before the URL
    if (match.index > lastIndex) {
      parts.push({
        text: text.substring(lastIndex, match.index),
        isUrl: false,
      });
    }
    
    // Add the URL
    parts.push({
      text: match[0],
      isUrl: true,
    });
    
    lastIndex = regex.lastIndex;
  }
  
  // Add remaining text after last URL
  if (lastIndex < text.length) {
    parts.push({
      text: text.substring(lastIndex),
      isUrl: false,
    });
  }
  
  // If no URLs found, return the whole text as one part
  if (parts.length === 0) {
    parts.push({
      text: text,
      isUrl: false,
    });
  }
  
  return parts;
}

export function Message({ message, dataStream, isLoading = false }: MessageProps) {
  const messageRole = message?.role ?? 'assistant';
  const messageContent = message?.content ?? '';
  const streamContent = dataStream?.content ?? '';

  const text = useThemeColor({}, 'text');
  const primary = useThemeColor({}, 'primary');
  const primaryForeground = useThemeColor({}, 'primaryForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');

  const isUser = messageRole === 'user';
  const displayContent = dataStream ? streamContent : messageContent;

  const handleLinkPress = async (url: string) => {
    console.log('🔗 [MESSAGE] Link pressed:', url);
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) {
        await Linking.openURL(url);
        console.log('✅ [MESSAGE] Opened URL:', url);
      } else {
        console.warn('⚠️ [MESSAGE] Cannot open URL:', url);
        Alert.alert('Cannot open link', `Unable to open: ${url}`);
      }
    } catch (error) {
      console.error('❌ [MESSAGE] Error opening URL:', error);
      Alert.alert('Error', 'Failed to open link');
    }
  };

  const renderTextWithLinks = (content: string, isUserMessage: boolean = false) => {
    const parts = parseTextWithUrls(content);
    
    const baseTextStyle = isUserMessage 
      ? [styles.userText, { color: primaryForeground }]
      : [styles.assistantText, { color: text }];
    
    const linkStyle = isUserMessage
      ? styles.linkText
      : [styles.linkText, { color: brandBlue }];
    
    return (
      <Text style={baseTextStyle}>
        {parts.map((part, index) => {
          if (part.isUrl) {
            return (
              <Text
                key={index}
                style={linkStyle}
                onPress={() => handleLinkPress(part.text)}
              >
                {part.text}
              </Text>
            );
          }
          return <Text key={index}>{part.text}</Text>;
        })}
      </Text>
    );
  };

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.messageWrapper,
          isUser && styles.userMessageWrapper,
        ]}
      >
        {/* Message content */}
        <View
          style={[
            styles.contentContainer,
            isUser && [
              styles.userBubble,
              {
                backgroundColor: primary,
              },
            ],
          ]}
        >
          {/* Attachments preview */}
          {message?.attachments && message.attachments.length > 0 && (
            <View style={styles.attachmentsContainer}>
              {message.attachments.map((attachment, index) => (
                <View key={index} style={styles.attachmentPreview}>
                  {attachment.type === 'image' ? (
                    <Image
                      source={{ uri: attachment.dataUrl }}
                      style={styles.imagePreview}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.pdfPreview}>
                      <Text style={styles.pdfText}>📄 {attachment.name}</Text>
                    </View>
                  )}
                </View>
              ))}
            </View>
          )}

          {/* Text content */}
          {isUser ? (
            renderTextWithLinks(displayContent, true)
          ) : (
            renderTextWithLinks(displayContent, false)
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  messageWrapper: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  userMessageWrapper: {
    justifyContent: 'flex-end',
    maxWidth: '85%',
    marginLeft: 'auto',
  },
  contentContainer: {
    flex: 1,
    gap: 12,
    minWidth: 0,
  },
  userBubble: {
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  userText: {
    fontSize: 16,
    lineHeight: 24,
  },
  assistantText: {
    fontSize: 16,
    lineHeight: 24,
  },
  linkText: {
    textDecorationLine: 'underline',
    opacity: 0.9,
  },
  attachmentsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  attachmentPreview: {
    borderRadius: 8,
    overflow: 'hidden',
  },
  imagePreview: {
    width: 120,
    height: 120,
    borderRadius: 8,
  },
  pdfPreview: {
    padding: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
    borderRadius: 8,
  },
  pdfText: {
    fontSize: 12,
  },
});

