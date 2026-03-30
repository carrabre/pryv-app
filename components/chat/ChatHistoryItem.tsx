/**
 * Chat History Item
 * Individual chat summary in the history list
 */

import React from 'react';
import { TouchableOpacity, Text, View, StyleSheet, type GestureResponderEvent } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { ChatSummary } from '@/hooks/useChatHistory';
import { PinIcon, XIcon } from '@/components/icons';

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
  const textTertiary = useThemeColor({}, 'textTertiary');
  const activeBackground = useThemeColor({}, 'surfaceElevated');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const brandBlueStrong = useThemeColor({}, 'brandBlueStrong');
  const destructive = useThemeColor({}, 'destructive');
  const historyActionIconColor = useThemeColor(
    { light: textSecondary, dark: '#FFFFFF' },
    'iconStrong'
  );
  const historyPinnedIconColor = useThemeColor(
    { light: brandBlueStrong, dark: '#FFFFFF' },
    'iconStrong'
  );
  const historyDeleteIconColor = useThemeColor(
    { light: destructive, dark: '#FFFFFF' },
    'iconStrong'
  );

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
        { borderColor: isActive ? brandBlueStrong : 'transparent' },
        isActive && [
          {
            backgroundColor: activeBackground,
            shadowColor: brandBlue,
          },
        ],
      ]}
      onPress={handlePress}
      activeOpacity={0.7}
    >
      <View style={styles.content}>
        <View style={styles.copyWrap}>
          <Text
            style={[
              styles.title,
              { color: isActive ? brandBlueStrong : text },
            ]}
            numberOfLines={1}
          >
            {chat.isPlaceholder ? 'New Chat' : chat.title || 'Untitled Chat'}
          </Text>
          <Text style={[styles.date, { color: isActive ? brandBlue : textTertiary }]}>
            {isStreaming
              ? 'Streaming…'
              : chat.isPlaceholder
              ? 'Just now'
              : formatDate(chat.updatedAt || chat.createdAt)}
          </Text>
        </View>
        <View style={styles.actions}>
          {!chat.isPlaceholder && onTogglePin ? (
            <TouchableOpacity
              onPress={handlePinPress}
              activeOpacity={0.7}
              disabled={isPinning}
              style={[styles.iconButton, chat.isPinned && { backgroundColor: 'rgba(92,190,254,0.14)' }]}
              accessibilityRole="button"
              accessibilityLabel={chat.isPinned ? 'Unpin chat' : 'Pin chat'}
            >
              <PinIcon
                size={14}
                color={chat.isPinned ? historyPinnedIconColor : historyActionIconColor}
                filled={Boolean(chat.isPinned)}
              />
            </TouchableOpacity>
          ) : null}
          {!chat.isPlaceholder && onDelete ? (
            <TouchableOpacity
              onPress={handleDeletePress}
              activeOpacity={0.7}
              disabled={isDeleting || isStreaming}
              style={styles.iconButton}
              accessibilityRole="button"
              accessibilityLabel="Delete chat"
            >
              <XIcon size={12} color={historyDeleteIconColor} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 20,
    marginVertical: 4,
  },
  content: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  copyWrap: {
    flex: 1,
    gap: 4,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  date: {
    fontSize: 12,
  },
  iconButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionDisabled: {
    opacity: 0.55,
  },
  activeGlow: {
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
});
