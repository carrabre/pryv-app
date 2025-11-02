/**
 * Chat Drawer
 * Sliding drawer menu with chat history, search, and new chat
 */

import React, { useState, useEffect } from 'react';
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
import { useChatHistory } from '@/hooks/useChatHistory';
import { ChatHistoryItem } from '@/components/chat/ChatHistoryItem';
import { PlusIcon, SearchIcon, XIcon } from '@/components/icons';
import type { ChatSummary } from '@/hooks/useChatHistory';
import * as Haptics from 'expo-haptics';

const DRAWER_WIDTH = Dimensions.get('window').width * 0.8;
const MAX_DRAWER_WIDTH = 320;
const FINAL_DRAWER_WIDTH = Math.min(DRAWER_WIDTH, MAX_DRAWER_WIDTH);

export interface ChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  userId?: string;
  currentChatId?: string;
}

export function ChatDrawer({
  isOpen,
  onClose,
  onSelectChat,
  onNewChat,
  userId,
  currentChatId,
}: ChatDrawerProps) {
  const insets = useSafeAreaInsets();
  const [searchQuery, setSearchQuery] = useState('');
  const { chatHistory, isLoading, fetchChatHistory } = useChatHistory(userId);

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const border = useThemeColor({}, 'border');
  const inputBackground = useThemeColor({}, 'inputBackground');

  // Animation values
  const translateX = useSharedValue(-FINAL_DRAWER_WIDTH);
  const backdropOpacity = useSharedValue(0);

  // Fetch chat history when drawer opens
  useEffect(() => {
    if (isOpen && userId) {
      console.log('📂 [DRAWER] Opening, fetching chat history for:', userId);
      fetchChatHistory(userId);
    }
  }, [isOpen, userId]);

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
  }, [isOpen]);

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

  // Filter chats by search query
  const filteredChats = chatHistory.filter((chat) =>
    chat.title?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleSelectChat = (chatId: string) => {
    console.log('📨 [DRAWER] Selected chat:', chatId);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSelectChat(chatId);
    onClose();
  };

  const handleNewChat = () => {
    console.log('✨ [DRAWER] New chat requested');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onNewChat();
    onClose();
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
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
            onPress={onClose}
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
                style={[styles.newChatButton, { borderColor: border }]}
                activeOpacity={0.7}
              >
                <PlusIcon size={16} color={text} />
                <Text style={[styles.newChatText, { color: text }]}>New Chat</Text>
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
                  isActive={item.id === currentChatId}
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
    shadowColor: '#000',
    shadowOffset: { width: 2, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 5,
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
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1.5,
  },
  newChatText: {
    fontSize: 14,
    fontWeight: '600',
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  searchInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: Platform.OS === 'ios' ? 11 : 8,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    padding: 0,
    fontWeight: '400',
  },
  clearButton: {
    padding: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchResults: {
    fontSize: 12,
    marginTop: 8,
    marginLeft: 4,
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
});

