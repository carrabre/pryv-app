/**
 * Chat Screen
 * Main chat interface with messages and input
 */

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
  Text,
  Modal,
  Pressable,
  AppState,
  AppStateStatus,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useChat } from '@/hooks/useChat';
import { useTheme } from '@/providers/ThemeProvider';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { Message } from '@/components/chat/Message';
import { ThinkingMessage } from '@/components/chat/ThinkingMessage';
import { MessageActions } from '@/components/chat/MessageActions';
import { MultimodalInput } from '@/components/chat/MultimodalInput';
import { Greeting } from '@/components/chat/Greeting';
import { ModelSelector } from '@/components/chat/ModelSelector';
import { PiiSettingsModal } from '@/components/chat/PiiSettingsModal';
import { PryvLogo } from '@/components/PryvLogo';
import { ThemedButton } from '@/components/ThemedButton';
import { ChatDrawer } from '@/components/ChatDrawer';
import { SettingsIcon, SunIcon, MoonIcon, MenuIcon, PlusIcon } from '@/components/icons';
import type { ModelId } from '@/constants/models';
import { supportsWebSearch, chatModels } from '@/constants/models';
import type { Attachment } from '@/utils/attachments';
import { hydrateContentWithPii } from '@/utils/piiSegments';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import { usePiiSettings } from '@/hooks/usePiiSettings';
import type { ChatMessage as ChatHookMessage } from '@/hooks/useChat';
import { hapticLight } from '@/utils/haptics';

export default function ChatScreen() {
  const router = useRouter();
  const scrollViewRef = useRef<ScrollView>(null);
  const shouldAutoScrollRef = useRef(true);
  const autoScrollPausedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const lastDistanceFromBottomRef = useRef(0);
  const { account, isAuthenticated, userHash } = useAccount();
  const { colorScheme, setThemeMode } = useTheme();
  const chatIdRef = useRef<string | null>(null);
  const lastPromptTitleRef = useRef('New chat');
  const [input, setInput] = useState('');
  const [selectedModel, setSelectedModel] = useState<ModelId>('gpt-5.2');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [showLimitModal, setShowLimitModal] = useState(false);
  const [showPiiModal, setShowPiiModal] = useState(false);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [streamingChatId, setStreamingChatId] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessagePreview, setEditingMessagePreview] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      hapticLight();
    }, [])
  );

  const modelsWithoutWebSearch = useMemo(
    () => chatModels.filter((model) => !model.supportsWebSearch).map((model) => model.id),
    []
  );
  const selectedModelSupportsWebSearch = supportsWebSearch(selectedModel);

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const subtleText = useThemeColor({}, 'textSecondary');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const destructive = useThemeColor({}, 'destructive');

  const {
    fetchChat,
    refreshHistory,
    upsertLocalChat,
    updateLocalChatTitle,
    cacheChatPiiParameters,
    cacheMessagePiiSegments,
    getCachedChatPiiParameters,
    getCachedMessagePiiSegments,
  } = useChatHistoryContext();

  const handleAssistantFinish = useCallback(
    (assistantMessage: ChatHookMessage) => {
      const activeChatId = chatIdRef.current;
      if (!activeChatId) {
        return;
      }

      upsertLocalChat({
        id: activeChatId,
        title: lastPromptTitleRef.current,
        updatedAt: assistantMessage?.createdAt ?? Date.now(),
        isPlaceholder: false,
      });
      if (assistantMessage?.metadata?.piiSegments?.length) {
        cacheMessagePiiSegments(activeChatId, assistantMessage.id, assistantMessage.metadata.piiSegments);
      }
      if (assistantMessage?.metadata?.piiParameters) {
        cacheChatPiiParameters(activeChatId, assistantMessage.metadata.piiParameters);
      }
      setStreamingChatId((current) => (current === activeChatId ? null : current));
    },
    [cacheChatPiiParameters, cacheMessagePiiSegments, upsertLocalChat]
  );

  const {
    messages,
    status,
    dataStream,
    chatId,
    askAi,
    stop,
    loadChat,
    startNewChat,
    limitInfo,
    clearLimitInfo,
    setMessages,
  } = useChat({
    userId: userHash || undefined,
    onFinish: handleAssistantFinish,
  });

  const {
    settings: piiSettings,
    isLoading: piiSettingsLoading,
    toggleSkipAll,
    toggleEntity,
  } = usePiiSettings();
  const piiEnabled = !piiSettings.skipAll && piiSettings.entities.length > 0;

  // Use global chat history context for fetching individual chats
  const appStateRef = useRef(AppState.currentState);
  const shouldRefreshOnActiveRef = useRef(false);
  const isStreamingRef = useRef(false);

  const [promptStatus, setPromptStatus] = useState<{ type: 'info' | 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    chatIdRef.current = chatId;
  }, [chatId]);

  const buildChatTitle = useCallback((raw?: string) => {
    if (!raw) {
      return 'New chat';
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return 'New chat';
    }
    const firstLine = trimmed.split(/\r?\n/)[0];
    return firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine;
  }, []);

  const deriveTitleFromMessages = useCallback(
    (chatMessages: Array<{ role: 'user' | 'assistant'; content: string }>) => {
      const firstUserMessage = chatMessages.find((msg) => msg.role === 'user' && msg.content?.trim());
      return buildChatTitle(firstUserMessage?.content);
    },
    [buildChatTitle]
  );

  const syncHistoryWithMessages = useCallback(
    (targetChatId: string, formattedMessages: Array<{ role: 'user' | 'assistant'; content: string; createdAt: number }>, explicitTitle?: string) => {
      if (!targetChatId || formattedMessages.length === 0) {
        return;
      }

      const createdAt = formattedMessages[0]?.createdAt ?? Date.now();
      const updatedAt = formattedMessages[formattedMessages.length - 1]?.createdAt ?? createdAt;
      const derivedTitle = explicitTitle || deriveTitleFromMessages(formattedMessages);

      upsertLocalChat({
        id: targetChatId,
        title: derivedTitle,
        createdAt,
        updatedAt,
        isPlaceholder: false,
      });
    },
    [deriveTitleFromMessages, upsertLocalChat]
  );

  // Log chat status changes
  useEffect(() => {
    console.log('🔄 [CHAT SCREEN] Chat status changed:', status);
  }, [status]);

  // Log messages changes
  useEffect(() => {
    console.log('💬 [CHAT SCREEN] Messages updated, count:', messages.length);
    if (messages.length > 0) {
      console.log('Last message:', messages[messages.length - 1]);
    }
  }, [messages]);

  // Log dataStream changes
  useEffect(() => {
    console.log('📊 [CHAT SCREEN] DataStream updated:', dataStream ? `Content length: ${dataStream.content.length}` : 'null');
    if (dataStream) {
      console.log('💫 [CHAT SCREEN] First data received - ThinkingMessage should hide now');
    }
  }, [dataStream]);

  useEffect(() => {
    if (limitInfo?.limitReached) {
      console.log('🚫 [CHAT SCREEN] Usage limit reached, showing upgrade modal');
      setShowLimitModal(true);
    }
  }, [limitInfo]);

  useEffect(() => {
    if (!selectedModelSupportsWebSearch && webSearchEnabled) {
      setWebSearchEnabled(false);
    }
  }, [selectedModelSupportsWebSearch, webSearchEnabled]);

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!isAuthenticated) {
      console.log('🔒 [CHAT SCREEN] Not authenticated, redirecting to login');
      router.replace('/login');
    } else {
      console.log('✅ [CHAT SCREEN] Authenticated, user:', account?.address);
    }
  }, [isAuthenticated]);

  // Prefetch the settings/manage screen so it feels instant when opened
  useEffect(() => {
    if (isAuthenticated) {
      router.prefetch('/manage');
    }
  }, [isAuthenticated, router]);

  // Auto-scroll to bottom when messages change, unless the user is reading older content
  useEffect(() => {
    if (
      scrollViewRef.current &&
      messages.length > 0 &&
      shouldAutoScrollRef.current &&
      !autoScrollPausedRef.current
    ) {
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 80);
    }
  }, [messages, dataStream]);

  const handleSubmit = async (attachments: Attachment[], webSearch: boolean) => {
    if (input.trim().length === 0 && attachments.length === 0) {
      console.log('⚠️ [CHAT SCREEN] Submit blocked - no input or attachments');
      return;
    }

    if (limitInfo?.limitReached) {
      console.warn('🚫 [CHAT SCREEN] Usage limit reached - blocking submission');
      setShowLimitModal(true);
      return;
    }

    // CRITICAL: Don't allow sending prompts until you have a valid userId
    if (!userHash || userHash.length < 10) {
      console.error('❌ [CHAT SCREEN] Cannot send prompt: userId not ready', userHash);
      console.error('❌ [CHAT SCREEN] userId length:', userHash?.length || 0);
      return;
    }

    const wasEditingMessageId = editingMessageId;
    const prompt = input;
    const optimisticTitle = buildChatTitle(prompt);
    lastPromptTitleRef.current = optimisticTitle;
    if (chatId) {
      const now = Date.now();
      upsertLocalChat({
        id: chatId,
        title: optimisticTitle,
        createdAt: now,
        updatedAt: now,
        isPlaceholder: true,
      });
      setStreamingChatId(chatId);
    }
    // Hide edit banner as soon as we submit a new request
    if (editingMessageId) {
      setEditingMessageId(null);
      setEditingMessagePreview(null);
    }
    setInput('');

    console.log('📤 [CHAT SCREEN] Submitting message:', {
      prompt: prompt.substring(0, 100) + (prompt.length > 100 ? '...' : ''),
      model: selectedModel,
      attachments: attachments.length,
      webSearch,
      userHash: userHash,
    });
    setPromptStatus({
      type: 'info',
      message: 'Sending… keep streaming until response arrives',
    });

    // Log web search details
    if (webSearch) {
      console.log('🌐 [CHAT SCREEN] Web search ENABLED for this query');
    }

    // Log attachment details
    if (attachments.length > 0) {
      console.log('📎 [CHAT SCREEN] Sending attachments:', attachments.length);
      attachments.forEach((attachment, index) => {
        console.log(`  📎 Attachment ${index + 1}:`, {
          name: attachment.name,
          type: attachment.type,
          mimeType: attachment.mimeType,
          dataUrlLength: attachment.dataUrl?.length || 0,
          dataUrlPreview: attachment.dataUrl?.substring(0, 100) + '...',
        });
      });
    }

    try {
      await askAi(prompt, {
        modelId: selectedModel,
        attachments,
        webSearch,
        piiSettings,
      });
      console.log('✅ [CHAT SCREEN] Message submitted successfully');
      if (wasEditingMessageId) {
        console.log('✏️ [CHAT SCREEN] Edited message re-sent, exiting edit mode');
        setEditingMessageId(null);
        setEditingMessagePreview(null);
      }
      setPromptStatus({
        type: 'success',
        message: `Chat ${chatId} stored (status: ready)`,
      });
    } catch (error) {
      setStreamingChatId((current) => (chatId && current === chatId ? null : current));
      console.error('❌ [CHAT SCREEN] Error submitting message:', error);
      setPromptStatus({
        type: 'error',
        message: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      });
    }
  };

  const handleThemeToggle = () => {
    // Toggle between light and dark, keeping system as an option in settings
    setThemeMode(colorScheme === 'dark' ? 'light' : 'dark');
  };

  const handleToggleWebSearch = () => {
    if (!selectedModelSupportsWebSearch) {
      return;
    }
    setWebSearchEnabled((prev) => !prev);
  };

  const handleSelectModel = (modelId: ModelId) => {
    const modelSupportsSearch = supportsWebSearch(modelId);
    if (webSearchEnabled && !modelSupportsSearch) {
      return;
    }
    setSelectedModel(modelId);
  };

  const handleStartEditMessage = useCallback(
    (message: ChatHookMessage) => {
      if (message.role !== 'user') {
        return;
      }

      if (status === 'streaming' || status === 'submitted') {
        stop();
        setStreamingChatId(null);
      }

      console.log('✏️ [CHAT SCREEN] Editing message', message.id);
      setEditingMessageId(message.id);
      setEditingMessagePreview(message.content);
      setInput(message.content);
      setPromptStatus({
        type: 'info',
        message: 'Editing previous message — send to regenerate response',
      });

      setMessages((prev) => {
        const targetIndex = prev.findIndex((m) => m.id === message.id);
        if (targetIndex === -1) {
          return prev;
        }
        return prev.slice(0, targetIndex);
      });

      autoScrollPausedRef.current = false;
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);
    },
    [setMessages, status, stop, setStreamingChatId, setPromptStatus, setShowScrollToBottom]
  );

  const handleCancelEdit = useCallback(() => {
    console.log('↩️ [CHAT SCREEN] Cancelled edit mode');
    setEditingMessageId(null);
    setEditingMessagePreview(null);
    setPromptStatus(null);
  }, []);

  const mapApiMessagesToChatMessages = useCallback(
    (
      chatIdValue: string,
      chatData: { messages?: any[]; piiParameters?: Record<string, string> } | null
    ) => {
      if (!chatData?.messages) {
        return [];
      }

      if (chatIdValue && chatData?.piiParameters) {
        cacheChatPiiParameters(chatIdValue, chatData.piiParameters);
      }

      const replacements =
        chatData?.piiParameters || getCachedChatPiiParameters(chatIdValue || '');

      return chatData.messages.map((msg) => {
        const baseMessage = {
          id: msg.id,
          role: msg.role as 'user' | 'assistant',
          content: msg.content ?? '',
          createdAt: msg.createdAt,
          attachments: msg.attachments,
        };

        if (baseMessage.role === 'assistant' && typeof baseMessage.content === 'string') {
          if (replacements) {
            const { text, segments } = hydrateContentWithPii(baseMessage.content, replacements);
            if (chatIdValue && segments.length > 0) {
              cacheMessagePiiSegments(chatIdValue, baseMessage.id, segments);
            }

            return {
              ...baseMessage,
              content: text,
              metadata:
                segments.length > 0
                  ? {
                      assistantMessageId: msg.id,
                      piiParameters: replacements,
                      piiSegments: segments,
                    }
                  : undefined,
            };
          }

          const cachedSegments = chatIdValue
            ? getCachedMessagePiiSegments(chatIdValue, baseMessage.id)
            : undefined;
          if (cachedSegments && cachedSegments.length > 0) {
            return {
              ...baseMessage,
              metadata: {
                assistantMessageId: msg.id,
                piiSegments: cachedSegments,
              },
            };
          }
        }

        return baseMessage;
      });
    },
    [
      cacheChatPiiParameters,
      cacheMessagePiiSegments,
      getCachedChatPiiParameters,
      getCachedMessagePiiSegments,
    ]
  );

  const handleSelectChat = async (selectedChatId: string) => {
    console.log('🔄 [CHAT SCREEN] Loading chat:', selectedChatId);
    if (!userHash) return;
    setPromptStatus(null);

    const chatData = await fetchChat(userHash, selectedChatId);
    if (chatData?.piiParameters) {
      cacheChatPiiParameters(selectedChatId, chatData.piiParameters);
    }
    const formattedMessages = mapApiMessagesToChatMessages(selectedChatId, chatData);
    if (chatData?.title) {
      updateLocalChatTitle(selectedChatId, chatData.title);
    }
    if (formattedMessages.length > 0) {
      loadChat(selectedChatId, formattedMessages);
      syncHistoryWithMessages(selectedChatId, formattedMessages, chatData?.title);
    }
  };

  const handleNewChat = () => {
    console.log('✨ [CHAT SCREEN] Creating new chat');
    setPromptStatus(null);
    autoScrollPausedRef.current = false;
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    startNewChat();
  };

  const handleStopStreaming = () => {
    stop();
    setStreamingChatId(null);
  };

  const pauseAutoScrollIfNeeded = useCallback(() => {
    // Only aggressively pause during streaming; otherwise keep existing behavior.
    if (status !== 'streaming' && status !== 'submitted') {
      return;
    }

    autoScrollPausedRef.current = true;
    shouldAutoScrollRef.current = false;
    setShowScrollToBottom(true);
  }, [status]);

  const handleScrollBeginDrag = useCallback(() => {
    isDraggingRef.current = true;
    pauseAutoScrollIfNeeded();
  }, [pauseAutoScrollIfNeeded]);

  const handleScrollEndDrag = useCallback(() => {
    isDraggingRef.current = false;

    // If the user ended the gesture at the bottom, resume auto-follow.
    if (lastDistanceFromBottomRef.current < 24) {
      autoScrollPausedRef.current = false;
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);
    }
  }, []);

  const handleMomentumScrollBegin = useCallback(() => {
    isDraggingRef.current = true;
  }, []);

  const handleMomentumScrollEnd = useCallback(() => {
    isDraggingRef.current = false;

    // If momentum finished at the bottom, resume auto-follow.
    if (lastDistanceFromBottomRef.current < 24) {
      autoScrollPausedRef.current = false;
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);
    }
  }, []);

  const handleScroll = useCallback((event: any) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distanceFromBottom =
      contentSize.height - (layoutMeasurement.height + contentOffset.y);

    const nearBottom = distanceFromBottom < 120;
    const atBottom = distanceFromBottom < 24;
    lastDistanceFromBottomRef.current = distanceFromBottom;

    // Allow auto-follow to resume when the user manually returns to the bottom.
    if (autoScrollPausedRef.current && atBottom && !isDraggingRef.current) {
      autoScrollPausedRef.current = false;
    }

    shouldAutoScrollRef.current = nearBottom && !autoScrollPausedRef.current;
    setShowScrollToBottom(autoScrollPausedRef.current ? !atBottom : !nearBottom);
  }, []);

  const handleScrollToBottom = useCallback(() => {
    if (!scrollViewRef.current) return;
    scrollViewRef.current.scrollToEnd({ animated: true });
    autoScrollPausedRef.current = false;
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
  }, []);

  const refreshActiveChat = useCallback(async () => {
    if (!userHash || !chatId) {
      console.log('⚠️ [CHAT SCREEN] Missing user or chat ID, skipping foreground refresh');
      shouldRefreshOnActiveRef.current = false;
      return;
    }

    try {
      console.log('🔁 [CHAT SCREEN] App returned to foreground, refreshing chat:', chatId);
      await refreshHistory();
      const chatData = await fetchChat(userHash, chatId);
      if (chatData?.piiParameters) {
        cacheChatPiiParameters(chatId, chatData.piiParameters);
      }
      const formattedMessages = mapApiMessagesToChatMessages(chatId, chatData);
      if (chatData?.title) {
        updateLocalChatTitle(chatId, chatData.title);
      }
      if (formattedMessages.length > 0) {
        loadChat(chatId, formattedMessages);
        syncHistoryWithMessages(chatId, formattedMessages, chatData?.title);
      }
    } catch (error) {
      console.error('❌ [CHAT SCREEN] Error refreshing chat on resume:', error);
    } finally {
      shouldRefreshOnActiveRef.current = false;
    }
  }, [chatId, fetchChat, loadChat, mapApiMessagesToChatMessages, refreshHistory, userHash]);

  useEffect(() => {
    const currentStreaming = status === 'streaming' || status === 'submitted';
    isStreamingRef.current = currentStreaming;

    const appIsActive = appStateRef.current === 'active';
    if (!currentStreaming && shouldRefreshOnActiveRef.current && appIsActive) {
      console.log('✅ [CHAT SCREEN] Stream finished while active; running deferred refresh');
      shouldRefreshOnActiveRef.current = false;
      refreshActiveChat();
    }
  }, [status, refreshActiveChat]);

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextAppState;

      if ((nextAppState === 'background' || nextAppState === 'inactive') && isStreamingRef.current) {
        console.log('⏸️ [CHAT SCREEN] App backgrounded during request, will refresh on return');
        shouldRefreshOnActiveRef.current = true;
      }

      const returningToActive =
        nextAppState === 'active' && (previousState === 'background' || previousState === 'inactive');

    if (returningToActive) {
      if (isStreamingRef.current) {
        console.log('⏯️ [CHAT SCREEN] Returned to foreground mid-stream; deferring refresh');
        return;
      }

      if (shouldRefreshOnActiveRef.current) {
        shouldRefreshOnActiveRef.current = false;
        refreshActiveChat();
      }
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => subscription.remove();
  }, [refreshActiveChat]);

  const handleCloseLimitModal = () => {
    setShowLimitModal(false);
  };

  const handleUpgrade = () => {
    setShowLimitModal(false);
    clearLimitInfo();
    router.push('/manage');
  };

  const daysUntilReset =
    typeof limitInfo?.daysUntilReset === 'number'
      ? Math.ceil(limitInfo.daysUntilReset)
      : null;

  // Edge swipe gesture to open drawer
  const edgeSwipeGesture = Gesture.Pan()
    .onUpdate((event) => {
      // Only trigger if swipe starts from left edge (first 50px)
      if (event.absoluteX < 50 && event.translationX > 20) {
        setIsDrawerOpen(true);
      }
    });

  if (!isAuthenticated) {
    return null;
  }

  return (
    <GestureDetector gesture={edgeSwipeGesture}>
      <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardView}
          keyboardVerticalOffset={0}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: border }]}>
            <View style={styles.headerLeft}>
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  setIsDrawerOpen(true);
                }}
                style={styles.menuButton}
                activeOpacity={0.6}
              >
                <MenuIcon size={22} color={text} />
              </TouchableOpacity>
              <PryvLogo size={28} />
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  handleNewChat();
                }}
                style={styles.headerIconButton}
                activeOpacity={0.6}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel="New chat"
              >
                <PlusIcon size={20} color={text} />
              </TouchableOpacity>
            </View>
            <View style={styles.headerRight}>
              <ModelSelector
                selectedModel={selectedModel}
                onSelectModel={handleSelectModel}
                disabled={status === 'streaming' || status === 'submitted'}
                disabledModels={webSearchEnabled ? modelsWithoutWebSearch : undefined}
              />
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  handleThemeToggle();
                }}
                style={styles.iconButton}
              >
                {colorScheme === 'dark' ? (
                  <SunIcon size={20} color={text} />
                ) : (
                  <MoonIcon size={20} color={text} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  router.push('/manage');
                }}
                style={styles.iconButton}
              >
                <SettingsIcon size={20} color={text} />
              </TouchableOpacity>
            </View>
          </View>

        {/* Messages */}
        <View style={styles.messagesWrapper}>
          <ScrollView
            ref={scrollViewRef}
            style={styles.messagesContainer}
            contentContainerStyle={styles.messagesContent}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={handleScroll}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={handleScrollEndDrag}
            onMomentumScrollBegin={handleMomentumScrollBegin}
            onMomentumScrollEnd={handleMomentumScrollEnd}
          >
            {messages.length === 0 && !dataStream && <Greeting />}
            
            {messages.map((message) => (
              <View key={message.id}>
                <Message message={message} />
                <MessageActions message={message} onEdit={handleStartEditMessage} />
              </View>
            ))}

            {/* Show loading animation when submitted OR when streaming but no data yet */}
            {(status === 'submitted' ||
              (status === 'streaming' && (!dataStream || !dataStream.content)) ||
              (streamingChatId !== null && streamingChatId === chatId)) && <ThinkingMessage />}
            
            {/* Show streaming message once we have data */}
            {status === 'streaming' && dataStream && dataStream.content && (
              <Message dataStream={dataStream} isLoading />
            )}
          </ScrollView>

          {showScrollToBottom && (
            <TouchableOpacity
              style={[styles.scrollToBottomButton, { backgroundColor: brandBlue }]}
              onPress={() => {
                hapticLight();
                handleScrollToBottom();
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.scrollToBottomText}>Jump to latest</Text>
            </TouchableOpacity>
          )}
        </View>

          {/* Input */}
          <View style={styles.inputWrapper}>
            {editingMessageId && (
              <View
                style={[
                  styles.editingBanner,
                  { backgroundColor: card, borderColor: border },
                ]}
              >
                <View style={styles.editingTextContainer}>
                  <Text style={[styles.editingLabel, { color: text }]}>Editing previous message</Text>
                  {editingMessagePreview ? (
                    <Text
                      numberOfLines={1}
                      style={[styles.editingPreview, { color: subtleText }]}
                    >
                      {editingMessagePreview}
                    </Text>
                  ) : null}
                </View>
                <TouchableOpacity
                  onPress={() => {
                    hapticLight();
                    handleCancelEdit();
                  }}
                  style={styles.editingCancelButton}
                >
                  <Text style={[styles.editingCancelText, { color: destructive }]}>Cancel</Text>
                </TouchableOpacity>
              </View>
            )}
            <MultimodalInput
              value={input}
              onChangeText={setInput}
              onSubmit={handleSubmit}
              onStop={handleStopStreaming}
              status={status}
              disabled={!isAuthenticated || !userHash || userHash.length < 10}
              onPressPiiSettings={() => setShowPiiModal(true)}
              piiEnabled={piiEnabled}
              piiCount={piiSettings.entities.length}
              piiDisabled={piiSettingsLoading}
              piiLoading={piiSettingsLoading}
              webSearchEnabled={webSearchEnabled}
              onToggleWebSearch={handleToggleWebSearch}
              webSearchDisabled={!selectedModelSupportsWebSearch}
            />
          </View>
        </KeyboardAvoidingView>

        {/* Chat Drawer */}
        <ChatDrawer
          isOpen={isDrawerOpen}
          onClose={() => setIsDrawerOpen(false)}
          onSelectChat={handleSelectChat}
          onNewChat={handleNewChat}
          userId={userHash || undefined}
          currentChatId={chatId}
          streamingChatId={streamingChatId}
        />

        {/* Usage Limit Modal */}
        <Modal
          visible={showLimitModal}
          transparent
          animationType="fade"
          onRequestClose={handleCloseLimitModal}
        >
          <Pressable
            style={styles.modalOverlay}
            onPress={() => {
              hapticLight();
              handleCloseLimitModal();
            }}
          >
            <Pressable
              style={[
                styles.limitModalContent,
                { backgroundColor: card, borderColor: border },
              ]}
              onPress={(event) => event.stopPropagation()}
            >
              <Text style={[styles.limitModalTitle, { color: text }]}>
                Usage Limit Reached
              </Text>
              <Text style={[styles.limitModalSubtitle, { color: subtleText }]}>
                You’ve used all available requests on your current plan. Upgrade to continue the conversation.
              </Text>
              {daysUntilReset !== null && (
                <Text style={[styles.limitModalInfo, { color: subtleText }]}>
                  Resets in about {daysUntilReset} day{daysUntilReset === 1 ? '' : 's'}.
                </Text>
              )}
              <View style={styles.limitModalActions}>
                <ThemedButton title="Later" variant="secondary" onPress={handleCloseLimitModal} />
                <ThemedButton title="Upgrade" onPress={handleUpgrade} />
              </View>
            </Pressable>
          </Pressable>
        </Modal>

        <PiiSettingsModal
          visible={showPiiModal}
          onClose={() => setShowPiiModal(false)}
          settings={piiSettings}
          toggleSkipAll={toggleSkipAll}
          toggleEntity={toggleEntity}
        />
      </SafeAreaView>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  menuButton: {
    padding: 6,
    marginRight: 6,
    marginLeft: -4,
  },
  headerIconButton: {
    padding: 8,
    marginLeft: -6,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconButton: {
    padding: 8,
  },
  messagesContainer: {
    flex: 1,
  },
  messagesWrapper: {
    flex: 1,
  },
  messagesContent: {
    flexGrow: 1,
    paddingVertical: 16,
  },
  scrollToBottomButton: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    elevation: 4,
  },
  scrollToBottomText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  inputWrapper: {
    padding: 16,
    paddingBottom: Platform.OS === 'ios' ? 8 : 16,
  },
  editingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
    gap: 12,
  },
  editingTextContainer: {
    flex: 1,
    gap: 2,
  },
  editingLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  editingPreview: {
    fontSize: 12,
  },
  editingCancelButton: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  editingCancelText: {
    fontSize: 12,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  limitModalContent: {
    width: '100%',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    gap: 16,
  },
  limitModalTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  limitModalSubtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  limitModalInfo: {
    fontSize: 12,
    lineHeight: 16,
  },
  limitModalActions: {
    flexDirection: 'row',
    gap: 12,
  },
  promptStatusText: {
    marginTop: 8,
    fontSize: 12,
    textAlign: 'center',
  },
});
