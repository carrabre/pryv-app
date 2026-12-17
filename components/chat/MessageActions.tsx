/**
 * Message Actions Component
 * Copy, thumbs up/down buttons for messages
 */

import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Text } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useThemeColor } from '@/hooks/useThemeColor';
import {
  CheckIcon,
  CopyIcon,
  ThumbUpIcon,
  ThumbDownIcon,
  EditIcon,
  LockIcon,
} from '@/components/icons';
import type { ChatMessage } from '@/hooks/useChat';
import { hapticLight } from '@/utils/haptics';

export interface MessageActionsProps {
  message: ChatMessage;
  onEdit?: (message: ChatMessage) => void;
  onBranch?: (message: ChatMessage) => void;
}

function PureMessageActions({ message, onEdit, onBranch }: MessageActionsProps) {
  const [copied, setCopied] = useState(false);
  const [vote, setVote] = useState<'up' | 'down' | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const mutedForeground = useThemeColor({}, 'mutedForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const surfaceSecondary = useThemeColor({}, 'surfaceElevated');
  const defaultActionIconColor = useThemeColor(
    { light: mutedForeground, dark: '#FFFFFF' },
    'iconStrong'
  );
  const activeActionIconColor = useThemeColor(
    { light: brandBlue, dark: '#FFFFFF' },
    'iconStrong'
  );

  const isUser = message.role === 'user';

  const handleCopy = async () => {
    hapticLight();
    await Clipboard.setStringAsync(message.content);
    setCopied(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const handleVote = (voteType: 'up' | 'down') => {
    hapticLight();
    if (vote === voteType) {
      setVote(null);
    } else {
      setVote(voteType);
      // TODO: Send vote to backend
    }
  };

  // For user messages, show edit + branch + copy
  if (isUser) {
    return (
      <View style={[styles.container, styles.userActionsContainer]}>
        {onEdit && (
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              onEdit(message);
            }}
            accessibilityRole="button"
            accessibilityLabel="Edit message"
            style={[styles.button, styles.userButton, { backgroundColor: surfaceSecondary }]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <EditIcon size={16} color={activeActionIconColor} />
          </TouchableOpacity>
        )}
        {onBranch && (
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              onBranch(message);
            }}
            testID="message-branch-button"
            accessibilityRole="button"
            accessibilityLabel="Branch"
            style={[styles.branchButton, { backgroundColor: surfaceSecondary }]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.branchButtonText, { color: activeActionIconColor }]}>Branch</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          onPress={handleCopy}
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy message'}
          style={[styles.button, styles.userButton, { backgroundColor: surfaceSecondary }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          {copied ? (
            <CheckIcon size={16} color={activeActionIconColor} />
          ) : (
            <CopyIcon size={16} color={defaultActionIconColor} />
          )}
        </TouchableOpacity>
        {message.metadata?.piiRedactionCounts?.length ? (
          <View style={[styles.badge, { backgroundColor: brandBlue }]}>
            <LockIcon size={12} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
    );
  }

  // For assistant messages, show all actions
  return (
    <View style={styles.container}>
      <TouchableOpacity
        onPress={handleCopy}
        accessibilityRole="button"
        accessibilityLabel={copied ? 'Copied' : 'Copy message'}
        style={styles.button}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        {copied ? (
          <CheckIcon size={16} color={activeActionIconColor} />
        ) : (
          <CopyIcon size={16} color={defaultActionIconColor} />
        )}
      </TouchableOpacity>

      <TouchableOpacity
        onPress={() => handleVote('up')}
        accessibilityRole="button"
        accessibilityLabel="Upvote message"
        style={styles.button}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <ThumbUpIcon
          size={16}
          color={vote === 'up' ? activeActionIconColor : defaultActionIconColor}
        />
      </TouchableOpacity>

      <TouchableOpacity
        onPress={() => handleVote('down')}
        accessibilityRole="button"
        accessibilityLabel="Downvote message"
        style={styles.button}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <ThumbDownIcon
          size={16}
          color={vote === 'down' ? activeActionIconColor : defaultActionIconColor}
        />
      </TouchableOpacity>
    </View>
  );
}

export const MessageActions = React.memo(PureMessageActions);

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 12,
    marginLeft: 16,
    marginTop: 10,
  },
  userActionsContainer: {
    marginLeft: 'auto',
    marginRight: 16,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  button: {
    padding: 4,
  },
  userButton: {
    width: 28,
    height: 28,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
  },
  badge: {
    width: 28,
    height: 28,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
  },
  branchButton: {
    minWidth: 58,
    height: 28,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  branchButtonText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
