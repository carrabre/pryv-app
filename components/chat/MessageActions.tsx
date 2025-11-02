/**
 * Message Actions Component
 * Copy, thumbs up/down buttons for messages
 */

import React, { useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useThemeColor } from '@/hooks/useThemeColor';
import { CopyIcon, ThumbUpIcon, ThumbDownIcon } from '@/components/icons';
import type { ChatMessage } from '@/hooks/useChat';

export interface MessageActionsProps {
  message: ChatMessage;
}

export function MessageActions({ message }: MessageActionsProps) {
  const [copied, setCopied] = useState(false);
  const [vote, setVote] = useState<'up' | 'down' | null>(null);

  const mutedForeground = useThemeColor({}, 'mutedForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');

  // Only show actions for assistant messages
  if (message.role !== 'assistant') {
    return null;
  }

  const handleCopy = async () => {
    await Clipboard.setStringAsync(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleVote = (voteType: 'up' | 'down') => {
    if (vote === voteType) {
      setVote(null);
    } else {
      setVote(voteType);
      // TODO: Send vote to backend
    }
  };

  return (
    <View style={styles.container}>
      <TouchableOpacity
        onPress={handleCopy}
        style={styles.button}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <CopyIcon
          size={16}
          color={copied ? brandBlue : mutedForeground}
        />
      </TouchableOpacity>

      <TouchableOpacity
        onPress={() => handleVote('up')}
        style={styles.button}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <ThumbUpIcon
          size={16}
          color={vote === 'up' ? brandBlue : mutedForeground}
        />
      </TouchableOpacity>

      <TouchableOpacity
        onPress={() => handleVote('down')}
        style={styles.button}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <ThumbDownIcon
          size={16}
          color={vote === 'down' ? brandBlue : mutedForeground}
        />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 8,
    marginLeft: 40,
    marginTop: 4,
  },
  button: {
    padding: 4,
  },
});

