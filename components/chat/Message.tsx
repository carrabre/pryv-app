/**
 * Message Component
 * Renders user and assistant chat messages
 */

import React from 'react';
import { View, Text, StyleSheet, Image, Linking, Alert, Platform } from 'react-native';
import Markdown, { MarkdownIt } from 'react-native-markdown-display';
import * as Clipboard from 'expo-clipboard';
import Toast from 'react-native-toast-message';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { ChatMessage, StreamData, PiiSegment } from '@/hooks/useChat';
import { PiiHighlight } from '@/components/chat/PiiHighlight';
import { PiiRedactionSummary } from '@/components/chat/PiiRedactionSummary';
import { hydrateContentWithPii, labelPiiSegments } from '@/utils/piiSegments';

export interface MessageProps {
  message?: ChatMessage;
  dataStream?: StreamData | null;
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
      lineHeight: 28,
    },
    paragraph: {
      marginTop: 0,
      marginBottom: 12,
      width: '100%',
    },
    link: {
      color: linkColor,
      fontWeight: '600',
      textDecorationLine: 'underline',
      flexShrink: 1,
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
      alignItems: 'flex-start',
      marginBottom: 6,
    },
    // ChatGPT-like list alignment: fixed-width icon gutter + wrapping content.
    // These keys are used by react-native-markdown-display's default list renderer.
    bullet_list_icon: {
      color: textColor,
      fontSize: 16,
      lineHeight: 24,
      width: 24,
      textAlign: 'right',
      paddingRight: 8,
    },
    ordered_list_icon: {
      color: textColor,
      fontSize: 16,
      lineHeight: 24,
      width: 24,
      textAlign: 'right',
      paddingRight: 8,
    },
    bullet_list_content: {
      flex: 1,
      minWidth: 0,
    },
    ordered_list_content: {
      flex: 1,
      minWidth: 0,
    },
    list_item_content: {
      flex: 1,
      minWidth: 0,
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

const PII_START_TAG = '[[PII|';
const PII_END_TAG = '[[/PII]]';

const encodeMetaValue = (value: string) => encodeURIComponent(value ?? '');

const decodeMetaValue = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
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

type PiiValues = Record<string, string>;

function readableAddress(address: string) {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

/**
 * An address gets the value of a label only where that sends nothing to a place the model chose: the
 * user's own link, as in [text](<URL_1>), and the recipient of a mail or phone link.
 */
function linkAddress(address: string, values: PiiValues) {
  const readable = readableAddress(address);
  const own = `<${readable.replace(/^<|>$/g, '')}>`;
  if (/^<URL_\d+>$/.test(own)) return values[own] || address;
  const [, scheme, recipient] = /^(mailto:(?=<EMAIL)|(?:tel|sms):(?=<PHONE))(<\w+_\d+>)(?:\?.*)?$/i.exec(readable) ?? [];
  if (!values[recipient]) return address;
  const query = address.indexOf('?');
  return `${scheme}${values[recipient].replace(/\s/g, '')}${query < 0 ? '' : address.slice(query)}`;
}

/**
 * The real values go in after the answer is parsed as Markdown, and only into visible text and code.
 * The model, or a page it read, chooses the addresses in an answer: a value inside one would leave
 * the phone with the request for it. Images are never loaded, because loading one is such a request.
 */
function createAnswerMarkdown(values: PiiValues) {
  const instance = MarkdownIt({
    typographer: true,
    linkify: true,
  });

  instance.linkify.add('pryvapp:', 'http:');
  instance.linkify.add('pryv:', 'http:');

  instance.core.ruler.push('pryv_values', (state: any) => {
    const plain = (text: string) => hydrateContentWithPii(text, values).text;
    for (const block of state.tokens) {
      if (block.type === 'fence' || block.type === 'code_block') block.content = plain(block.content);
      let openLinks = 0;
      block.children = block.children?.flatMap((token: any) => {
        openLinks += token.type === 'link_open' ? 1 : token.type === 'link_close' ? -1 : 0;
        if (token.type === 'text') {
          const { text, segments } = hydrateContentWithPii(token.content, values);
          token.content = insertPiiMarkersIntoContent(text, segments);
        } else if (token.type === 'code_inline') {
          token.content = plain(token.content);
        } else if (token.type === 'image') {
          const address = String(token.attrGet('src') ?? '');
          const host = /^(?:https?:)?\/\/([^/?#]+)/i.exec(address)?.[1];
          const label = new state.Token('text', '', 0);
          label.content = `[${['Image', plain(token.content), host && `from ${host}`].filter(Boolean).join(' ')}]`;
          if (openLinks > 0) return [label];
          const open = new state.Token('link_open', 'a', 1);
          open.attrSet('href', address);
          return [open, label, new state.Token('link_close', 'a', -1)];
        }
        return [token];
      }) ?? block.children;
    }
  });

  return instance;
}

const createLinkRule = (values: PiiValues) =>
  function link(node: any, children: React.ReactNode[], _parent: any, styles: any) {
    const url = linkAddress(String(node?.attributes?.href ?? '').trim(), values);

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
      } catch {
        Alert.alert('Copy failed', 'Unable to copy link to clipboard right now.');
      }
    };

    const openUrl = async () => {
      try {
        const supported = await Linking.canOpenURL(url);
        if (!supported) {
          Alert.alert('Cannot open link', `Unable to open: ${url}`);
          return;
        }
        await Linking.openURL(url);
      } catch {
        Alert.alert('Error', 'Failed to open link');
      }
    };

    // The model chose this address, so the user sees all of it, undecoded, before it is opened.
    const askBeforeOpening = () => {
      if (!url) return;
      const readable = readableAddress(url);
      // Shorter values, such as a year, are part of too many ordinary addresses.
      const holdsValue = Object.values(values).some((value) => value.length >= 5 && readable.includes(value));
      Alert.alert(
        'Open this link?',
        `${holdsValue ? 'The address contains personal details from this chat.\n\n' : ''}${url}`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Copy', onPress: () => void copyUrl() },
          { text: 'Open', onPress: () => void openUrl() },
        ]
      );
    };

    return (
      <Text
        key={node.key}
        accessibilityRole="link"
        style={styles.link}
        onPress={askBeforeOpening}
        onLongPress={Platform.OS !== 'web' ? copyUrl : undefined}
      >
        {children}
      </Text>
    );
  };

const createMarkdownRules = (values: PiiValues) => ({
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
  link: createLinkRule(values),
  // The library's name for a link around a line break.
  blocklink: createLinkRule(values),
  // Not reached, because images are links by now. The library's own rule would load them.
  image: () => null,
});

export const Message = React.memo(function Message({ message, dataStream }: MessageProps) {
  const messageRole = message?.role ?? 'assistant';
  const messageContent = message?.content ?? '';
  const streamContent = dataStream?.content ?? '';

  const text = useThemeColor({}, 'text');
  const card = useThemeColor({}, 'surfaceBrand');
  const surfaceElevated = useThemeColor({}, 'surfaceElevated');
  const borderStrong = useThemeColor({}, 'borderStrong');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const assistantQuoteBackground = useThemeColor({}, 'hover');
  const assistantQuoteBorder = useThemeColor({}, 'border');
  const userQuoteBackground = useThemeColor({}, 'hover');
  const userQuoteBorder = useThemeColor({}, 'border');

  const isUser = messageRole === 'user';
  const displayContent = dataStream ? streamContent : messageContent;
  const activePiiSegments = dataStream?.piiSegments ?? message?.metadata?.piiSegments;
  const activePiiCounts = dataStream?.piiRedactionCounts ?? message?.metadata?.piiRedactionCounts;
  const labelled = React.useMemo(
    () => labelPiiSegments(displayContent, activePiiSegments),
    [displayContent, activePiiSegments]
  );
  // A question keeps its labels: they show what the model was sent. By content, so that a streamed
  // answer does not build a new parser for every chunk.
  const valuesJson = JSON.stringify(isUser ? {} : { ...message?.metadata?.piiParameters, ...labelled.values });
  const values = React.useMemo(() => JSON.parse(valuesJson) as PiiValues, [valuesJson]);
  const markdownRules = React.useMemo(() => createMarkdownRules(values), [values]);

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
        textColor: text,
        linkColor: brandBlue,
        quoteBackground: userQuoteBackground,
        quoteBorder: userQuoteBorder,
      }),
    [brandBlue, text, userQuoteBackground, userQuoteBorder]
  );

  const markdownItInstance = React.useMemo(() => createAnswerMarkdown(values), [values]);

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
              backgroundColor: card,
              borderColor: borderStrong,
              },
            ],
            !isUser && {
              backgroundColor: surfaceElevated,
              borderColor: 'transparent',
            },
          ]}
        >
          {isUser ? (
            <View style={styles.userHeader}>
              <Text style={[styles.userHeaderLabel, { color: brandBlue }]}>PROMPT</Text>
            </View>
          ) : null}
          {/* Attachments preview */}
          {message?.attachments && message.attachments.length > 0 && (
            <View style={styles.attachmentsContainer}>
              {message.attachments.map((attachment, index) => (
                <View key={index} style={styles.attachmentPreview}>
                  {attachment.type === 'image' ? (
                    <Image
                      source={{ uri: attachment.dataUrl as string }}
                      style={styles.imagePreview}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.pdfPreview}>
                      <Text style={styles.pdfText}>
                        {attachment.type === 'video'
                          ? 'VIDEO'
                          : attachment.type === 'csv'
                          ? 'CSV'
                          : '📄'}{' '}
                        {attachment.name}
                      </Text>
                    </View>
                  )}
                </View>
              ))}
            </View>
          )}

          {/* Text content */}
          {renderMarkdownContent(labelled.text, isUser)}
          {!isUser && message?.metadata?.incomplete && (
            <Text accessibilityRole="alert" style={[styles.incompleteNote, { color: text }]}>
              {message.metadata.stoppedEarly
                ? 'Stopped. This answer is not saved.'
                : 'Incomplete response: the connection ended before the reply finished.'}
            </Text>
          )}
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
});

const styles = StyleSheet.create({
  incompleteNote: {
    fontSize: 13,
    fontStyle: 'italic',
    marginTop: 6,
    opacity: 0.75,
  },
  container: {
    width: '100%',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  messageWrapper: {
    flexDirection: 'row',
    width: '100%',
  },
  userMessageWrapper: {
    justifyContent: 'flex-end',
    maxWidth: '84%',
    marginLeft: 'auto',
  },
  contentContainer: {
    gap: 10,
    minWidth: 0,
    maxWidth: '100%',
  },
  userBubble: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  userHeader: {
    marginBottom: 2,
  },
  userHeaderLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  attachmentsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  attachmentPreview: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  imagePreview: {
    width: 120,
    height: 120,
    borderRadius: 14,
  },
  pdfPreview: {
    padding: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
    borderRadius: 14,
  },
  pdfText: {
    fontSize: 12,
  },
});
