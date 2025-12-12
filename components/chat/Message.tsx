/**
 * Message Component
 * Renders user and assistant chat messages
 */

import React from 'react';
import { View, Text, StyleSheet, Image, Linking, Alert, Platform, TouchableOpacity } from 'react-native';
import Markdown, { MarkdownIt } from 'react-native-markdown-display';
import * as Clipboard from 'expo-clipboard';
import Toast from 'react-native-toast-message';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { ChatMessage, StreamData, PiiSegment } from '@/hooks/useChat';
import { PiiHighlight } from '@/components/chat/PiiHighlight';
import { PiiRedactionSummary } from '@/components/chat/PiiRedactionSummary';
import { CopyIcon } from '@/components/icons';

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

interface ParsedMarker {
  placeholder: string;
  entityType: string;
  label: string;
  value: string;
}

const ruleStyles = StyleSheet.create({
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '100%',
  },
  copyIconButton: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

const PII_START_TAG = '[[PII|';
const PII_END_TAG = '[[/PII]]';

const encodeMetaValue = (value: string) => encodeURIComponent(value ?? '');

const decodeMetaValue = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    console.warn('Failed to decode PII metadata value', value, error);
    return value;
  }
};

const insertPiiMarkersIntoContent = (content: string, segments?: PiiSegment[]) => {
  if (!segments || segments.length === 0 || !content) {
    return content;
  }

  const sorted = [...segments].sort((a, b) => a.start - b.start);
  let builder = '';
  let lastIndex = 0;

  sorted.forEach((segment) => {
    const safeStart = Math.max(segment.start, lastIndex);
    const safeEnd = Math.max(safeStart, Math.min(segment.end, content.length));
    if (safeStart > content.length) {
      return;
    }

    builder += content.slice(lastIndex, safeStart);
    const segmentText = content.slice(safeStart, safeEnd);
    if (segmentText.length === 0) {
      lastIndex = safeEnd;
      return;
    }

    const markerStart = `${PII_START_TAG}${encodeMetaValue(segment.placeholder)}|${encodeMetaValue(
      segment.entityType
    )}|${encodeMetaValue(segment.label)}]]`;
    builder += `${markerStart}${segmentText}${PII_END_TAG}`;
    lastIndex = safeEnd;
  });

  builder += content.slice(lastIndex);
  return builder;
};

const parseMarkedContent = (content: string | undefined): (string | ParsedMarker)[] => {
  if (!content || !content.includes(PII_START_TAG)) {
    return [content || ''];
  }

  const parts: (string | ParsedMarker)[] = [];
  let cursor = 0;

  while (cursor < content.length) {
    const startIndex = content.indexOf(PII_START_TAG, cursor);
    if (startIndex === -1) {
      parts.push(content.slice(cursor));
      break;
    }

    if (startIndex > cursor) {
      parts.push(content.slice(cursor, startIndex));
    }

    const metaEnd = content.indexOf(']]', startIndex);
    if (metaEnd === -1) {
      parts.push(content.slice(startIndex));
      break;
    }

    const metaChunk = content.slice(startIndex + PII_START_TAG.length, metaEnd);
    const [placeholder = '', entityType = '', label = ''] = metaChunk.split('|');
    const closeIndex = content.indexOf(PII_END_TAG, metaEnd + 2);
    if (closeIndex === -1) {
      parts.push(content.slice(startIndex));
      break;
    }

    const value = content.slice(metaEnd + 2, closeIndex);
    parts.push({
      placeholder: decodeMetaValue(placeholder),
      entityType: decodeMetaValue(entityType),
      label: decodeMetaValue(label),
      value,
    });

    cursor = closeIndex + PII_END_TAG.length;
  }

  return parts;
};

const createMarkdownRules = ({
  copyIconColor,
  copyButtonBg,
}: {
  copyIconColor: string;
  copyButtonBg: string;
}) => ({
  text: (node: any, _children: React.ReactNode, _parent: any, styles: any, inheritedStyles = {}) => {
    const fragments = parseMarkedContent(node.content);
    return (
      <Text key={node.key} style={[inheritedStyles, styles.text]}>
        {fragments.map((fragment, index) =>
          typeof fragment === 'string' ? (
            fragment
          ) : (
            <PiiHighlight
              key={`${node.key}-pii-${index}`}
              value={fragment.value}
              label={fragment.label}
              entityType={fragment.entityType}
            />
          )
        )}
      </Text>
    );
  },
  link: (node: any, children: React.ReactNode[], _parent: any, styles: any) => {
    const href: string =
      node?.attributes?.href ??
      node?.attributes?.src ??
      node?.attributes?.url ??
      '';

    // Best-effort fallback: sometimes the child text is the URL itself.
    const fallbackText =
      typeof children?.[0] === 'string' ? (children[0] as string) : '';
    const url = String(href || fallbackText || '').trim();

    const openUrl = async () => {
      if (!url) return;
      try {
        const supported = await Linking.canOpenURL(url);
        if (!supported) {
          Alert.alert('Cannot open link', `Unable to open: ${url}`);
          return;
        }
        await Linking.openURL(url);
      } catch (error) {
        console.error('❌ [MESSAGE] Error opening URL:', error);
        Alert.alert('Error', 'Failed to open link');
      }
    };

    const copyUrl = async () => {
      if (!url) return;
      try {
        await Clipboard.setStringAsync(url);
        const preview = url.length > 60 ? `${url.slice(0, 57)}…` : url;
        Toast.show({
          type: 'success',
          text1: 'Link copied',
          text2: preview,
          position: 'bottom',
          visibilityTime: 2000,
        });
      } catch (error) {
        console.error('❌ [MESSAGE] Failed to copy link:', error);
        Alert.alert('Copy failed', 'Unable to copy link to clipboard right now.');
      }
    };

    return (
      <View key={node.key} style={ruleStyles.linkRow}>
        <Text
          style={styles.link}
          onPress={openUrl}
          onLongPress={Platform.OS !== 'web' ? copyUrl : undefined}
        >
          {children}
        </Text>
        <TouchableOpacity
          onPress={copyUrl}
          style={[ruleStyles.copyIconButton, { backgroundColor: copyButtonBg }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Copy link"
          accessibilityHint="Copies this link to your clipboard"
        >
          <CopyIcon size={14} color={copyIconColor} />
        </TouchableOpacity>
      </View>
    );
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
  const linkCopyBg = useThemeColor(
    { light: 'rgba(59,130,246,0.12)', dark: 'rgba(96,165,250,0.25)' },
    'hover'
  );

  const isUser = messageRole === 'user';
  const displayContent = dataStream ? streamContent : messageContent;
  const activePiiSegments = dataStream?.piiSegments ?? message?.metadata?.piiSegments;
  const activePiiCounts = dataStream?.piiRedactionCounts ?? message?.metadata?.piiRedactionCounts;
  const copyIconColor = isUser ? primaryForeground : brandBlue;
  const markdownRules = React.useMemo(
    () =>
      createMarkdownRules({
        copyIconColor,
        copyButtonBg: linkCopyBg,
      }),
    [copyIconColor, linkCopyBg]
  );
  const contentWithMarkers = React.useMemo(
    () => insertPiiMarkersIntoContent(displayContent, activePiiSegments),
    [displayContent, activePiiSegments]
  );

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

  const renderMarkdownContent = (content: string, isUserMessage: boolean = false) => {
    return (
      <Markdown
        markdownit={markdownItInstance}
        style={isUserMessage ? userMarkdownStyles : assistantMarkdownStyles}
        rules={markdownRules}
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
          {renderMarkdownContent(contentWithMarkers, isUser)}
          {!isUser &&
            ((activePiiSegments && activePiiSegments.length > 0) ||
              (activePiiCounts && activePiiCounts.length > 0)) && (
              <PiiRedactionSummary segments={activePiiSegments} counts={activePiiCounts} />
            )}
          {isUser && activePiiCounts && activePiiCounts.length > 0 && (
            <PiiRedactionSummary counts={activePiiCounts} variant="user" />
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
