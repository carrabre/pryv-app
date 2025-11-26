/**
 * Message Component
 * Renders user and assistant chat messages
 */

import React from 'react';
import { View, Text, StyleSheet, Image, Linking, Alert } from 'react-native';
import Markdown, { MarkdownIt } from 'react-native-markdown-display';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { ChatMessage, StreamData } from '@/hooks/useChat';

export interface MessageProps {
  message?: ChatMessage;
  dataStream?: StreamData | null;
  isLoading?: boolean;
}

const createMarkdownStyles = ({
  textColor,
  linkColor,
  quoteBackground,
  quoteBorder,
}: {
  textColor: string;
  linkColor: string;
  quoteBackground: string;
  quoteBorder: string;
}) =>
  StyleSheet.create({
    body: {
      width: '100%',
    },
    text: {
      color: textColor,
      fontSize: 16,
      lineHeight: 24,
    },
    paragraph: {
      marginTop: 0,
      marginBottom: 12,
      flexDirection: 'row',
      flexWrap: 'wrap',
      width: '100%',
    },
    link: {
      color: linkColor,
      fontWeight: '600',
      textDecorationLine: 'underline',
    },
    strong: {
      color: textColor,
      fontWeight: '600',
    },
    em: {
      color: textColor,
      fontStyle: 'italic',
    },
    blockquote: {
      backgroundColor: quoteBackground,
      borderColor: quoteBorder,
      borderLeftWidth: 4,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 12,
    },
    bullet_list: {
      width: '100%',
      marginBottom: 12,
    },
    ordered_list: {
      width: '100%',
      marginBottom: 12,
    },
    list_item: {
      flexDirection: 'row',
      justifyContent: 'flex-start',
      marginBottom: 6,
    },
    heading1: {
      color: textColor,
      fontSize: 28,
      fontWeight: '600',
      marginBottom: 12,
      flexDirection: 'row',
    },
    heading2: {
      color: textColor,
      fontSize: 22,
      fontWeight: '600',
      marginBottom: 10,
      flexDirection: 'row',
    },
    heading3: {
      color: textColor,
      fontSize: 18,
      fontWeight: '600',
      marginBottom: 8,
      flexDirection: 'row',
    },
  });

export function Message({ message, dataStream, isLoading = false }: MessageProps) {
  const messageRole = message?.role ?? 'assistant';
  const messageContent = message?.content ?? '';
  const streamContent = dataStream?.content ?? '';

  const text = useThemeColor({}, 'text');
  const primary = useThemeColor({}, 'primary');
  const primaryForeground = useThemeColor({}, 'primaryForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const assistantQuoteBackground = useThemeColor({}, 'hover');
  const assistantQuoteBorder = useThemeColor({}, 'border');
  const userQuoteBackground = useThemeColor(
    { light: '#18181B', dark: '#E5E5E5' },
    'hover'
  );
  const userQuoteBorder = useThemeColor(
    { light: '#27272A', dark: '#D4D4D8' },
    'border'
  );

  const isUser = messageRole === 'user';
  const displayContent = dataStream ? streamContent : messageContent;

  const assistantMarkdownStyles = React.useMemo(
    () =>
      createMarkdownStyles({
        textColor: text,
        linkColor: brandBlue,
        quoteBackground: assistantQuoteBackground,
        quoteBorder: assistantQuoteBorder,
      }),
    [text, brandBlue, assistantQuoteBackground, assistantQuoteBorder]
  );

  const userMarkdownStyles = React.useMemo(
    () =>
      createMarkdownStyles({
        textColor: primaryForeground,
        linkColor: primaryForeground,
        quoteBackground: userQuoteBackground,
        quoteBorder: userQuoteBorder,
      }),
    [primaryForeground, userQuoteBackground, userQuoteBorder]
  );

  const markdownItInstance = React.useMemo(() => {
    const instance = MarkdownIt({
      typographer: true,
      linkify: true,
    });

    instance.linkify.add('pryvapp:', 'http:');
    instance.linkify.add('pryv:', 'http:');

    return instance;
  }, []);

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

  const renderMarkdownContent = (
    content: string,
    isUserMessage: boolean = false
  ) => {
    return (
      <Markdown
        markdownit={markdownItInstance}
        style={isUserMessage ? userMarkdownStyles : assistantMarkdownStyles}
        onLinkPress={(url) => {
          handleLinkPress(url);
          return false;
        }}
      >
        {content || ''}
      </Markdown>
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
          {renderMarkdownContent(displayContent, isUser)}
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
