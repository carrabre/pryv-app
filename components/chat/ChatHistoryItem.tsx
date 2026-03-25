/**
 * Chat History Item
 * Individual chat summary in the history list
 */

import React from 'react';
import { TouchableOpacity, Text, View, StyleSheet, type GestureResponderEvent } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { ChatSummary } from '@/hooks/useChatHistory';
import { PinIcon } from '@/components/icons';

export interface ChatHistoryItemProps {
  chat: ChatSummary;
  onPress: (chatId: string) => void;
  onTogglePin?: (chat: ChatSummary) => void;
  onDelete?: (chat: ChatSummary) => void;
  isPinning?: boolean;
  isDeleting?: boolean;
  isActive?: boolean;
  isStreaming?: boolean;
}

export function ChatHistoryItem({
  chat,
  onPress,
  onTogglePin,
  onDelete,
  isPinning = false,
  isDeleting = false,
  isActive = false,
  isStreaming = false,
}: ChatHistoryItemProps) {
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const border = useThemeColor({}, 'border');
  const activeBackground = useThemeColor({}, 'surfaceSecondary');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const inputBackground = useThemeColor({}, 'inputBackground');
  const destructive = useThemeColor({}, 'destructive');

  const formatDate = (timestamp: number) => {
    if (chat.isPlaceholder) {
      return 'Just now';
    }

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

  const handlePress = () => {
    onPress(chat.id);
  };

  const handlePinPress = (event: GestureResponderEvent) => {
    event.stopPropagation();
    if (!onTogglePin || chat.isPlaceholder || isPinning) {
      return;
    }
    onTogglePin(chat);
  };

  const handleDeletePress = (event: GestureResponderEvent) => {
    event.stopPropagation();
    if (!onDelete || chat.isPlaceholder || isDeleting || isStreaming) {
      return;
    }
    onDelete(chat);
  };

  return (
    <TouchableOpacity
      style={[
        styles.container,
        { borderBottomColor: border },
        isActive && [
          styles.activeGlow,
          {
            backgroundColor: activeBackground,
            borderColor: brandBlue,
            borderBottomColor: brandBlue,
            shadowColor: brandBlue,
          },
        ],
      ]}
      onPress={handlePress}
      activeOpacity={0.7}
    >
      <View style={styles.content}>
        <Text style={[styles.title, { color: text }]} numberOfLines={1}>
          {chat.isPlaceholder ? 'New Chat' : chat.title || 'Untitled Chat'}
        </Text>
        <View style={styles.meta}>
          <Text style={[styles.date, { color: textSecondary }]}>
            {isStreaming ? 'Streaming…' : chat.isPlaceholder ? 'Just now' : formatDate(chat.updatedAt || chat.createdAt)}
          </Text>
          <View style={styles.actions}>
            {!chat.isPlaceholder && onTogglePin ? (
              <TouchableOpacity
                onPress={handlePinPress}
                activeOpacity={0.7}
                disabled={isPinning}
                style={[
                  styles.pinButton,
                  { borderColor: border },
                  chat.isPinned && {
                    backgroundColor: inputBackground,
                    borderColor: brandBlue,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel={chat.isPinned ? 'Unpin chat' : 'Pin chat'}
              >
                <PinIcon
                  size={12}
                  color={chat.isPinned ? brandBlue : textSecondary}
                  filled={Boolean(chat.isPinned)}
                />
              </TouchableOpacity>
            ) : null}
            {!chat.isPlaceholder && onDelete ? (
              <TouchableOpacity
                onPress={handleDeletePress}
                activeOpacity={0.7}
                disabled={isDeleting || isStreaming}
                style={[
                  styles.deleteButton,
                  { borderColor: destructive },
                  (isDeleting || isStreaming) && styles.actionDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Delete chat"
              >
                <Text style={[styles.deleteButtonText, { color: destructive }]}>Delete</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: 'transparent',
    borderRadius: 18,
    marginHorizontal: 8,
    marginVertical: 4,
  },
  content: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  date: {
    fontSize: 12,
  },
  pinButton: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButton: {
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  deleteButtonText: {
    fontSize: 11,
    fontWeight: '600',
  },
  actionDisabled: {
    opacity: 0.55,
  },
  activeGlow: {
    borderWidth: 1,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
});
