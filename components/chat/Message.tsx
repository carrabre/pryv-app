/**
 * Message Component
 * Renders user and assistant chat messages
 */

import React from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import Markdown from 'react-native-markdown-display';
import { useThemeColor } from '@/hooks/useThemeColor';
import { Avatar } from '@/components/ui/Avatar';
import type { ChatMessage, StreamData } from '@/hooks/useChat';

export interface MessageProps {
  message?: ChatMessage;
  dataStream?: StreamData | null;
  isLoading?: boolean;
}

export function Message({ message, dataStream, isLoading = false }: MessageProps) {
  const messageRole = message?.role ?? 'assistant';
  const messageContent = message?.content ?? '';
  const streamContent = dataStream?.content ?? '';

  const text = useThemeColor({}, 'text');
  const primary = useThemeColor({}, 'primary');
  const primaryForeground = useThemeColor({}, 'primaryForeground');
  const background = useThemeColor({}, 'background');

  const isUser = messageRole === 'user';
  const displayContent = dataStream ? streamContent : messageContent;

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.messageWrapper,
          isUser && styles.userMessageWrapper,
        ]}
      >
        {/* Avatar for assistant */}
        {!isUser && (
          <View style={styles.avatarContainer}>
            <Avatar type="assistant" size={28} />
          </View>
        )}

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
            <Text
              style={[
                styles.userText,
                { color: primaryForeground },
              ]}
            >
              {displayContent}
            </Text>
          ) : (
            <Markdown
              style={{
                body: { 
                  color: text, 
                  fontSize: 16, 
                  lineHeight: 24,
                },
                paragraph: { 
                  marginTop: 0, 
                  marginBottom: 8,
                },
                code_inline: {
                  backgroundColor: background,
                  borderRadius: 4,
                  paddingHorizontal: 4,
                  paddingVertical: 2,
                },
                code_block: {
                  backgroundColor: background,
                  borderRadius: 8,
                  padding: 12,
                  marginVertical: 8,
                },
                fence: {
                  backgroundColor: background,
                  borderRadius: 8,
                  padding: 12,
                  marginVertical: 8,
                },
              }}
            >
              {displayContent}
            </Markdown>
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
  avatarContainer: {
    width: 28,
    height: 28,
  },
  contentContainer: {
    flex: 1,
    gap: 12,
    minWidth: 0,
  },
  userBubble: {
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  userText: {
    fontSize: 16,
    lineHeight: 24,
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

