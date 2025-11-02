/**
 * Chat History Item
 * Individual chat summary in the history list
 */

import React from 'react';
import { TouchableOpacity, Text, View, StyleSheet } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { ChatSummary } from '@/hooks/useChatHistory';

export interface ChatHistoryItemProps {
  chat: ChatSummary;
  onPress: (chatId: string) => void;
  isActive?: boolean;
}

export function ChatHistoryItem({ chat, onPress, isActive = false }: ChatHistoryItemProps) {
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const border = useThemeColor({}, 'border');
  const activeBackground = useThemeColor({}, 'hover');

  const formatDate = (timestamp: number) => {
    // Handle invalid or missing timestamps
    if (!timestamp || isNaN(timestamp)) {
      return '';
    }

    const date = new Date(timestamp);
    
    // Check if date is valid
    if (isNaN(date.getTime())) {
      return '';
    }

    const now = new Date();
    const diffInMs = now.getTime() - date.getTime();
    const diffInHours = diffInMs / (1000 * 60 * 60);
    const diffInDays = diffInMs / (1000 * 60 * 60 * 24);

    if (diffInHours < 24) {
      return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    } else if (diffInDays < 7) {
      return date.toLocaleDateString('en-US', { weekday: 'short' });
    } else {
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
  };

  return (
    <TouchableOpacity
      style={[
        styles.container,
        { borderBottomColor: border },
        isActive && { backgroundColor: activeBackground },
      ]}
      onPress={() => onPress(chat.id)}
      activeOpacity={0.7}
    >
      <View style={styles.content}>
        <Text style={[styles.title, { color: text }]} numberOfLines={1}>
          {chat.title || 'Untitled Chat'}
        </Text>
        <Text style={[styles.date, { color: textSecondary }]}>
          {formatDate(chat.updatedAt || chat.createdAt)}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  content: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  date: {
    fontSize: 12,
  },
});

