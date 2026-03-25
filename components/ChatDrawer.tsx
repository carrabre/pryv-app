/**
 * Chat Drawer
 * Sliding drawer menu with chat history, search, and new chat
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  FlatList,
  Modal,
  Dimensions,
  Platform,
  Alert,
} from 'react-native';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { ChatHistoryItem } from '@/components/chat/ChatHistoryItem';
import { PlusIcon, SearchIcon, SettingsIcon, XIcon } from '@/components/icons';
import type { ChatSummary } from '@/hooks/useChatHistory';
import { hapticLight, hapticMedium } from '@/utils/haptics';
import Toast from 'react-native-toast-message';

const DRAWER_WIDTH = Dimensions.get('window').width * 0.8;
const MAX_DRAWER_WIDTH = 320;
const FINAL_DRAWER_WIDTH = Math.min(DRAWER_WIDTH, MAX_DRAWER_WIDTH);

export interface ChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  onManage?: () => void;
  userId?: string;
  currentChatId?: string;
  streamingChatId?: string | null;
}

export function ChatDrawer({
  isOpen,
  onClose,
  onSelectChat,
  onNewChat,
  onManage,
  userId,
  currentChatId,
  streamingChatId,
}: ChatDrawerProps) {
  const insets = useSafeAreaInsets();
  const [searchQuery, setSearchQuery] = useState('');
  const [pinningChatIds, setPinningChatIds] = useState<Record<string, true>>({});
  const [deletingChatIds, setDeletingChatIds] = useState<Record<string, true>>({});
  // Use global chat history context - data is already prefetched at app level
  const { chatHistory, isLoading, refreshHistory, setChatPinned, deleteChat } = useChatHistoryContext();

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const border = useThemeColor({}, 'border');
  const inputBackground = useThemeColor({}, 'inputBackground');
  const brandBlue = useThemeColor({}, 'brandBlue');

  // Animation values
  const translateX = useSharedValue(-FINAL_DRAWER_WIDTH);
  const backdropOpacity = useSharedValue(0);

  // Refresh chat history when drawer opens (data is already prefetched)
  useEffect(() => {
    if (isOpen && userId) {
      console.log('📂 [DRAWER] Opening, refreshing chat history');
      refreshHistory();
    }
  }, [isOpen, userId, refreshHistory]);

  // Animate drawer open/close
  useEffect(() => {
    if (isOpen) {
      translateX.value = withSpring(0, {
        damping: 20,
        stiffness: 90,
      });
      backdropOpacity.value = withTiming(1, { duration: 300 });
    } else {
      translateX.value = withSpring(-FINAL_DRAWER_WIDTH, {
        damping: 20,
        stiffness: 90,
      });
      backdropOpacity.value = withTiming(0, { duration: 200 });
    }
  }, [backdropOpacity, isOpen, translateX]);

  // Pan gesture for swipe
  const panGesture = Gesture.Pan()
    .onUpdate((event) => {
      if (event.translationX < 0) {
        translateX.value = Math.max(event.translationX, -FINAL_DRAWER_WIDTH);
      }
    })
    .onEnd((event) => {
      if (event.translationX < -FINAL_DRAWER_WIDTH / 3 || event.velocityX < -500) {
        translateX.value = withSpring(-FINAL_DRAWER_WIDTH);
        backdropOpacity.value = withTiming(0);
        runOnJS(onClose)();
      } else {
        translateX.value = withSpring(0);
        backdropOpacity.value = withTiming(1);
      }
    });

  const drawerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const displayChats = useMemo(() => {
    if (!currentChatId) {
      return chatHistory;
    }

    const isCurrentChatInHistory = chatHistory.some((chat) => chat.id === currentChatId);
    if (isCurrentChatInHistory) {
      return chatHistory;
    }

    const placeholderChat: ChatSummary = {
      id: currentChatId,
      title: 'New Chat',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isPlaceholder: true,
    };

    return [placeholderChat, ...chatHistory];
  }, [chatHistory, currentChatId]);

  // Filter chats by search query
  const filteredChats = displayChats.filter((chat) =>
    chat.title?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleSelectChat = (chatId: string) => {
    console.log('📨 [DRAWER] Selected chat:', chatId);
    hapticLight();
    onSelectChat(chatId);
    onClose();
  };

  const handleNewChat = () => {
    console.log('✨ [DRAWER] New chat requested');
    hapticMedium();
    onNewChat();
    onClose();
  };

  const handleTogglePin = useCallback(
    async (chat: ChatSummary) => {
      if (!userId || chat.isPlaceholder) {
        return;
      }

      setPinningChatIds((prev) => ({ ...prev, [chat.id]: true }));
      try {
        await setChatPinned(userId, chat.id, !Boolean(chat.isPinned));
        hapticLight();
      } catch (err: any) {
        if (err?.code === 'MAX_PINNED_CHATS_REACHED') {
          const maxPinnedChats =
            typeof err?.maxPinnedChats === 'number' ? err.maxPinnedChats : 5;
          Toast.show({
            type: 'error',
            text1: 'Pin limit reached',
            text2: `You can pin up to ${maxPinnedChats} chats`,
          });
        } else {
          Toast.show({
            type: 'error',
            text1: 'Unable to update pin',
            text2: err?.message || 'Please try again.',
          });
        }
      } finally {
        setPinningChatIds((prev) => {
          const next = { ...prev };
          delete next[chat.id];
          return next;
        });
      }
    },
    [setChatPinned, userId]
  );

  const performDeleteChat = useCallback(
    async (chat: ChatSummary) => {
      if (!userId || chat.isPlaceholder || streamingChatId === chat.id) {
        return;
      }

      setDeletingChatIds((prev) => ({ ...prev, [chat.id]: true }));
      try {
        await deleteChat(userId, chat.id);
        if (currentChatId === chat.id) {
          onNewChat();
        }
        hapticLight();
        Toast.show({
          type: 'success',
          text1: 'Chat deleted',
          text2: 'Conversation removed successfully.',
        });
      } catch (err: any) {
        Toast.show({
          type: 'error',
          text1: 'Unable to delete chat',
          text2: err?.message || 'Please try again.',
        });
      } finally {
        setDeletingChatIds((prev) => {
          const next = { ...prev };
          delete next[chat.id];
          return next;
        });
      }
    },
    [currentChatId, deleteChat, onNewChat, streamingChatId, userId]
  );

  const handleDeleteChat = useCallback(
    (chat: ChatSummary) => {
      if (!userId || chat.isPlaceholder || streamingChatId === chat.id) {
        return;
      }

      Alert.alert(
        'Delete chat',
        'This chat will be permanently deleted. This action cannot be undone.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              void performDeleteChat(chat);
            },
          },
        ],
        { cancelable: true }
      );
    },
    [performDeleteChat, streamingChatId, userId]
  );

  const handleClearSearch = () => {
    setSearchQuery('');
    hapticLight();
  };

  if (!isOpen) {
    return null;
  }

  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.container}>
        {/* Backdrop */}
        <Animated.View
          style={[styles.backdrop, backdropStyle]}
        >
          <TouchableOpacity
            style={styles.backdropTouchable}
            activeOpacity={1}
            onPress={() => {
              hapticLight();
              onClose();
            }}
          />
        </Animated.View>

        {/* Drawer */}
        <GestureDetector gesture={panGesture}>
          <Animated.View
            style={[
              styles.drawer,
              {
                width: FINAL_DRAWER_WIDTH,
                backgroundColor: background,
                paddingTop: insets.top,
              },
              drawerStyle,
            ]}
          >
            {/* Header */}
            <View style={styles.header}>
              <Text style={[styles.headerTitle, { color: text }]}>Chat History</Text>
              <TouchableOpacity
                onPress={handleNewChat}
                style={[styles.newChatButton, { backgroundColor: brandBlue }]}
                activeOpacity={0.7}
              >
                <PlusIcon size={16} color="#FFFFFF" />
                <Text style={styles.newChatText}>New Chat</Text>
              </TouchableOpacity>
            </View>

            {/* Search */}
            <View style={styles.searchContainer}>
              <View style={[styles.searchInputWrapper, { backgroundColor: inputBackground, borderColor: border }]}>
                <SearchIcon size={18} color={textSecondary} />
                <TextInput
                  style={[styles.searchInput, { color: text }]}
                  placeholder="Search conversations..."
                  placeholderTextColor={textSecondary}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  clearButtonMode="never"
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity
                    onPress={handleClearSearch}
                    style={styles.clearButton}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <XIcon size={14} color={textSecondary} />
                  </TouchableOpacity>
                )}
              </View>
              {searchQuery.length > 0 && (
                <Text style={[styles.searchResults, { color: textSecondary }]}>
                  {filteredChats.length} {filteredChats.length === 1 ? 'result' : 'results'}
                </Text>
              )}
            </View>

            {/* Chat List */}
            <FlatList
              data={filteredChats}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <ChatHistoryItem
                  chat={item}
                  onPress={handleSelectChat}
                  onTogglePin={handleTogglePin}
                  onDelete={handleDeleteChat}
                  isPinning={Boolean(pinningChatIds[item.id])}
                  isDeleting={Boolean(deletingChatIds[item.id])}
                  isActive={item.id === currentChatId}
                  isStreaming={streamingChatId === item.id}
                />
              )}
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Text style={[styles.emptyText, { color: textSecondary }]}>
                    {isLoading
                      ? 'Loading chats...'
                      : searchQuery
                      ? 'No chats found'
                      : 'No chat history yet'}
                  </Text>
                </View>
              }
            />

            {onManage ? (
              <View style={styles.footer}>
                <TouchableOpacity
                  onPress={() => {
                    hapticLight();
                    onManage();
                    onClose();
                  }}
                  style={[styles.manageButton, { borderColor: border, backgroundColor: inputBackground }]}
                  activeOpacity={0.75}
                >
                  <SettingsIcon size={16} color={text} />
                  <Text style={[styles.manageButtonText, { color: text }]}>Settings</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </Animated.View>
        </GestureDetector>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  backdropTouchable: {
    flex: 1,
  },
  drawer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderTopRightRadius: 32,
    borderBottomRightRadius: 32,
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 2, height: 0 },
        shadowOpacity: 0.25,
        shadowRadius: 8,
      },
      android: {
        elevation: 8,
      },
    }),
  },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '600',
    marginBottom: 12,
  },
  newChatButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 18,
    minHeight: 44,  // Touch target size
  },
  newChatText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  searchInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 12 : 8,
    borderRadius: 18,
    borderWidth: 1,
    minHeight: 44,  // Touch target size
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    padding: 0,
    fontWeight: '400',
  },
  clearButton: {
    padding: 8,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 32,  // Adequate touch target
    minWidth: 32,
  },
  searchResults: {
    fontSize: 12,
    marginTop: 8,
    marginLeft: 0,
    fontWeight: '500',
  },
  emptyContainer: {
    paddingVertical: 32,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
  },
  footer: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    paddingTop: 12,
  },
  manageButton: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  manageButtonText: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
});
