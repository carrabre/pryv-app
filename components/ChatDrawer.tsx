import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import { useThemeColor } from '@/hooks/useThemeColor';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { useChatContext } from '@/providers/ChatProvider';
import { useAccount } from '@/providers/AccountProvider';
import { loadAccountKeysState } from '@/lib/chat/accountKeysClient';
import { ChatHistoryItem } from '@/components/chat/ChatHistoryItem';
import { AccountPanel } from '@/components/chat/AccountPanel';
import { LottieLoading } from '@/components/LottieLoading';
import { PryvBrandBall } from '@/components/chat/PryvBrandBall';
import { PlusIcon, SearchIcon, SettingsIcon, XIcon } from '@/components/icons';
import type { ChatSummary } from '@/hooks/useChatHistory';
import { hapticLight, hapticMedium } from '@/utils/haptics';

export type ChatDrawerPanel = 'history' | 'account' | 'subscription';

export interface ChatDrawerProps {
  isOpen: boolean;
  panel: ChatDrawerPanel;
  onClose: () => void;
  onPanelChange: (panel: ChatDrawerPanel) => void;
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  onRequireAuth?: () => void;
  isAuthenticated?: boolean;
  userId?: string;
  currentChatId?: string;
  streamingChatId?: string | null;
}

const HISTORY_PANEL_MAX = 317;

export function ChatDrawer({
  isOpen,
  panel,
  onClose,
  onPanelChange,
  onSelectChat,
  onNewChat,
  onRequireAuth,
  isAuthenticated = false,
  userId,
  currentChatId,
  streamingChatId,
}: ChatDrawerProps) {
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [searchQuery, setSearchQuery] = useState('');
  const [pinningChatIds, setPinningChatIds] = useState<Record<string, true>>({});
  const [deletingChatIds, setDeletingChatIds] = useState<Record<string, true>>({});
  const { chatHistory, isLoading, olderChatsNotice, refreshHistory, setChatPinned, deleteChat } = useChatHistoryContext();
  const { clearPendingRequestForChat, abandonAllPromptWork } = useChatContext();
  const { account, user } = useAccount();

  const background = useThemeColor({}, 'surfaceOverlay');
  const surface = useThemeColor({}, 'surface');
  const surfaceElevated = useThemeColor({}, 'surfaceElevated');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const textTertiary = useThemeColor({}, 'textTertiary');
  const drawerIconColor = useThemeColor({ light: textSecondary, dark: '#FFFFFF' }, 'iconStrong');
  const newChatIconColor = useThemeColor({ light: text, dark: '#FFFFFF' }, 'iconStrong');
  const newChatIconBackground = useThemeColor(
    { light: '#FFFFFF', dark: surfaceElevated },
    'surfaceElevated'
  );

  const historyPanelWidth = Math.min(screenWidth * 0.82, HISTORY_PANEL_MAX);
  const panelWidth = panel === 'history' ? historyPanelWidth : screenWidth;

  const translateX = useSharedValue(-panelWidth);
  const backdropOpacity = useSharedValue(0);

  useEffect(() => {
    if (isOpen && userId) {
      refreshHistory();
    }
  }, [isOpen, refreshHistory, userId]);

  useEffect(() => {
    if (isOpen) {
      translateX.value = withSpring(0, {
        damping: 22,
        stiffness: 160,
      });
      backdropOpacity.value = withTiming(1, { duration: 220 });
      return;
    }

    translateX.value = withTiming(-panelWidth, { duration: 220 });
    backdropOpacity.value = withTiming(0, { duration: 180 });
  }, [backdropOpacity, isOpen, panelWidth, translateX]);

  useEffect(() => {
    translateX.value = isOpen ? 0 : -panelWidth;
  }, [isOpen, panelWidth, translateX]);

  // Until the user has an account key, only this phone can open the chats: say so where they are
  // listed, before the phone is lost.
  const [chatsOnlyHere, setChatsOnlyHere] = useState(false);
  const canCreateAccountKey =
    isOpen && Boolean(user?.encryptedChatV2Enabled) && chatHistory.some((chat) => !chat.isPlaceholder);
  useEffect(() => {
    if (!canCreateAccountKey || !userId || !account?.address) {
      setChatsOnlyHere(false);
      return;
    }
    let current = true;
    loadAccountKeysState({
      userHash: userId,
      walletAddress: account.address,
      signMessage: (message) => account.signMessage({ message }),
    }).then(
      (state) => {
        if (current) setChatsOnlyHere(state.storageEpoch === 'legacy');
      },
      () => {}
    );
    return () => {
      current = false;
    };
  }, [account, canCreateAccountKey, userId]);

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

  const filteredChats = useMemo(
    () =>
      displayChats.filter((chat) =>
        chat.title?.toLowerCase().includes(searchQuery.toLowerCase())
      ),
    [displayChats, searchQuery]
  );

  const drawerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const panGesture = Gesture.Pan()
    .onUpdate((event) => {
      if (event.translationX < 0) {
        translateX.value = Math.max(event.translationX, -panelWidth);
      }
    })
    .onEnd((event) => {
      if (event.translationX < -(panelWidth * 0.25) || event.velocityX < -420) {
        translateX.value = withTiming(-panelWidth, { duration: 180 });
        backdropOpacity.value = withTiming(0, { duration: 150 });
        runOnJS(onClose)();
      } else {
        translateX.value = withSpring(0, {
          damping: 22,
          stiffness: 160,
        });
        backdropOpacity.value = withTiming(1, { duration: 180 });
      }
    });

  const handleSelectChat = (chatId: string) => {
    hapticLight();
    onSelectChat(chatId);
    onClose();
  };

  const handleNewChat = () => {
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
        Toast.show({
          type: 'error',
          text1: 'Unable to update pin',
          text2: err?.message || 'Please try again.',
          position: 'bottom',
        });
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
        // A pending request for the deleted chat must not resume and save it again.
        await clearPendingRequestForChat(chat.id).catch(() => undefined);
        if (currentChatId === chat.id) {
          onNewChat();
        }
        Toast.show({
          type: 'success',
          text1: 'Chat deleted',
          text2: 'Conversation removed successfully.',
          position: 'bottom',
        });
      } catch (err: any) {
        Toast.show({
          type: 'error',
          text1: 'Unable to delete chat',
          text2: err?.message || 'Please try again.',
          position: 'bottom',
        });
      } finally {
        setDeletingChatIds((prev) => {
          const next = { ...prev };
          delete next[chat.id];
          return next;
        });
      }
    },
    [clearPendingRequestForChat, currentChatId, deleteChat, onNewChat, streamingChatId, userId]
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
        ]
      );
    },
    [performDeleteChat, streamingChatId, userId]
  );

  const handleFooterPress = () => {
    hapticLight();
    if (!isAuthenticated) {
      onRequireAuth?.();
      onClose();
      return;
    }
    onPanelChange('account');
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
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <TouchableOpacity
            style={styles.backdropTouchable}
            activeOpacity={1}
            onPress={() => {
              hapticLight();
              onClose();
            }}
          />
        </Animated.View>

        <GestureDetector gesture={panGesture}>
          <Animated.View
            style={[
              styles.drawer,
              drawerStyle,
              {
                width: panelWidth,
                backgroundColor: panel === 'history' ? background : surface,
                paddingTop: panel === 'history' ? insets.top + 12 : 0,
                borderTopRightRadius: panel === 'history' ? 32 : 0,
                borderBottomRightRadius: panel === 'history' ? 32 : 0,
              },
            ]}
          >
            {panel === 'history' ? (
              <View style={styles.historyFill}>
                <View style={styles.historyTop}>
                  <View style={styles.historyIdentity}>
                    <PryvBrandBall size={44} glow={false} />
                    <Text style={[styles.historyTitle, { color: text }]}>My chats</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => {
                      hapticLight();
                      onClose();
                    }}
                    style={[styles.iconCircle, { backgroundColor: surfaceElevated }]}
                  >
                    <XIcon size={16} color={text} />
                  </TouchableOpacity>
                </View>

                <View style={styles.searchSection}>
                  <View
                    style={[
                      styles.searchInputWrapper,
                      {
                        backgroundColor: surfaceElevated,
                        borderColor: border,
                      },
                    ]}
                  >
                    <SearchIcon size={18} color={drawerIconColor} />
                    <TextInput
                      style={[styles.searchInput, { color: text }]}
                      placeholder="Search chats"
                      placeholderTextColor={textTertiary}
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>

                  <TouchableOpacity
                    onPress={handleNewChat}
                    style={[
                      styles.newChatRow,
                      {
                        backgroundColor: surfaceElevated,
                        borderColor: border,
                      },
                    ]}
                  >
                    <View style={[styles.miniIcon, { backgroundColor: newChatIconBackground }]}>
                      <PlusIcon size={15} color={newChatIconColor} />
                    </View>
                    <Text style={[styles.newChatText, { color: text }]}>New chat</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.listHeader}>
                  <Text style={[styles.listHeaderText, { color: textSecondary }]}>My chats</Text>
                  {isLoading ? (
                    <View style={styles.listHeaderLoader}>
                      <LottieLoading size={22} />
                    </View>
                  ) : null}
                </View>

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
                  contentContainerStyle={styles.listContent}
                  showsVerticalScrollIndicator={false}
                  ListEmptyComponent={
                    <View style={styles.emptyContainer}>
                      {isLoading ? (
                        <View style={styles.emptyLoader}>
                          <LottieLoading size={32} />
                        </View>
                      ) : null}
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

                {olderChatsNotice ? (
                  <View style={[styles.keyHint, { backgroundColor: surfaceElevated, borderColor: border }]}>
                    <Text accessibilityRole="alert" style={[styles.keyHintText, { color: text }]}>{olderChatsNotice}</Text>
                  </View>
                ) : null}

                {chatsOnlyHere ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={handleFooterPress}
                    style={[styles.keyHint, { backgroundColor: surfaceElevated, borderColor: border }]}
                  >
                    <Text style={[styles.keyHintText, { color: text }]}>
                      Your chats open only on this phone. Create an account key and save its recovery key, so that you
                      do not lose them with the phone.
                      {user?.hasLegacyChats
                        ? ' Until then, your older chats also stay readable on Pryv’s server. After that, Pryv deletes the readable originals.'
                        : null}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                  onPress={handleFooterPress}
                  style={[
                    styles.accountFooter,
                    {
                      backgroundColor: surfaceElevated,
                      borderColor: border,
                      marginBottom: Math.max(14, insets.bottom + 6),
                    },
                  ]}
                >
                  <View style={styles.accountFooterCopy}>
                    <PryvBrandBall size={34} glow={false} />
                    <Text style={[styles.accountFooterText, { color: text }]}>Private Account</Text>
                  </View>
                  <SettingsIcon size={18} color={text} />
                </TouchableOpacity>
              </View>
            ) : (
              <AccountPanel
                mode={panel === 'subscription' ? 'subscription' : 'account'}
                onClose={onClose}
                onRequireAuth={onRequireAuth}
                onBeforeDeleteAllChats={abandonAllPromptWork}
                onAfterDeleteAllChats={onNewChat}
              />
            )}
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
    backgroundColor: 'rgba(0,0,0,0.42)',
  },
  backdropTouchable: {
    flex: 1,
  },
  drawer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 3, height: 0 },
        shadowOpacity: 0.14,
        shadowRadius: 18,
      },
      android: {
        elevation: 14,
      },
    }),
  },
  historyFill: {
    flex: 1,
    paddingHorizontal: 12,
  },
  historyTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 2,
    paddingBottom: 12,
  },
  historyIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  historyTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchSection: {
    gap: 10,
  },
  searchInputWrapper: {
    minHeight: 46,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    padding: 0,
  },
  newChatRow: {
    minHeight: 46,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 10,
  },
  miniIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newChatText: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  listHeader: {
    paddingTop: 24,
    paddingBottom: 12,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  listHeaderText: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  listHeaderLoader: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingBottom: 20,
  },
  emptyContainer: {
    paddingVertical: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyLoader: {
    width: 40,
    height: 40,
    marginBottom: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 14,
  },
  keyHint: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
  },
  keyHintText: {
    fontSize: 13,
    lineHeight: 18,
  },
  accountFooter: {
    marginTop: 'auto',
    minHeight: 48,
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  accountFooterCopy: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  accountFooterText: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
});
