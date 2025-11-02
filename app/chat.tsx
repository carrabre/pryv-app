/**
 * Chat Screen
 * Main chat interface with messages and input
 */

import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
  Text,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useChat } from '@/hooks/useChat';
import { useTheme } from '@/providers/ThemeProvider';
import { Message } from '@/components/chat/Message';
import { ThinkingMessage } from '@/components/chat/ThinkingMessage';
import { MessageActions } from '@/components/chat/MessageActions';
import { MultimodalInput } from '@/components/chat/MultimodalInput';
import { Greeting } from '@/components/chat/Greeting';
import { ModelSelector } from '@/components/chat/ModelSelector';
import { PryvLogo } from '@/components/PryvLogo';
import { ChatDrawer } from '@/components/ChatDrawer';
import { SettingsIcon, SunIcon, MoonIcon, MenuIcon } from '@/components/icons';
import { useChatHistory } from '@/hooks/useChatHistory';
import type { ModelId } from '@/constants/models';
import type { Attachment } from '@/utils/attachments';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';

export default function ChatScreen() {
  const router = useRouter();
  const scrollViewRef = useRef<ScrollView>(null);
  const { account, isAuthenticated, userHash } = useAccount();
  const { colorScheme, setThemeMode } = useTheme();
  const [input, setInput] = useState('');
  const [selectedModel, setSelectedModel] = useState<ModelId>('gpt-5');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const border = useThemeColor({}, 'border');

  const { messages, status, dataStream, chatId, askAi, stop, loadChat, startNewChat } = useChat({
    userId: userHash || undefined,
  });

  const { fetchChat } = useChatHistory(userHash || undefined);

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
    console.log('📊 [CHAT SCREEN] DataStream updated:', dataStream);
  }, [dataStream]);

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!isAuthenticated) {
      console.log('🔒 [CHAT SCREEN] Not authenticated, redirecting to login');
      router.replace('/login');
    } else {
      console.log('✅ [CHAT SCREEN] Authenticated, user:', account?.address);
    }
  }, [isAuthenticated]);

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    if (scrollViewRef.current && messages.length > 0) {
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  }, [messages, dataStream]);

  const handleSubmit = async (attachments: Attachment[], webSearch: boolean) => {
    if (input.trim().length === 0 && attachments.length === 0) {
      console.log('⚠️ [CHAT SCREEN] Submit blocked - no input or attachments');
      return;
    }

    const prompt = input;
    setInput('');

    console.log('📤 [CHAT SCREEN] Submitting message:', {
      prompt: prompt.substring(0, 100) + (prompt.length > 100 ? '...' : ''),
      model: selectedModel,
      attachments: attachments.length,
      webSearch,
      userId: account?.address,
    });

    try {
      await askAi(prompt, {
        modelId: selectedModel,
        attachments,
        webSearch,
      });
      console.log('✅ [CHAT SCREEN] Message submitted successfully');
    } catch (error) {
      console.error('❌ [CHAT SCREEN] Error submitting message:', error);
    }
  };

  const handleThemeToggle = () => {
    // Toggle between light and dark, keeping system as an option in settings
    setThemeMode(colorScheme === 'dark' ? 'light' : 'dark');
  };

  const handleSelectChat = async (selectedChatId: string) => {
    console.log('🔄 [CHAT SCREEN] Loading chat:', selectedChatId);
    if (!userHash) return;

    const chatData = await fetchChat(userHash, selectedChatId);
    if (chatData && chatData.messages) {
      // Convert API messages to ChatMessage format
      const formattedMessages = chatData.messages.map((msg) => ({
        id: msg.id,
        role: msg.role as 'user' | 'assistant',
        content: msg.content,
        createdAt: msg.createdAt,
      }));
      loadChat(selectedChatId, formattedMessages);
    }
  };

  const handleNewChat = () => {
    console.log('✨ [CHAT SCREEN] Creating new chat');
    startNewChat();
  };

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
                onPress={() => setIsDrawerOpen(true)}
                style={styles.menuButton}
                activeOpacity={0.6}
              >
                <MenuIcon size={22} color={text} />
              </TouchableOpacity>
              <PryvLogo size={28} />
              <View style={styles.betaBadge}>
                <Text style={styles.betaText}>Beta</Text>
              </View>
            </View>
            <View style={styles.headerRight}>
              <ModelSelector
                selectedModel={selectedModel}
                onSelectModel={setSelectedModel}
                disabled={status === 'streaming' || status === 'submitted'}
              />
              <TouchableOpacity
                onPress={handleThemeToggle}
                style={styles.iconButton}
              >
                {colorScheme === 'dark' ? (
                  <SunIcon size={20} color={text} />
                ) : (
                  <MoonIcon size={20} color={text} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => router.push('/manage')}
                style={styles.iconButton}
              >
                <SettingsIcon size={20} color={text} />
              </TouchableOpacity>
            </View>
          </View>

        {/* Messages */}
        <ScrollView
          ref={scrollViewRef}
          style={styles.messagesContainer}
          contentContainerStyle={styles.messagesContent}
          showsVerticalScrollIndicator={false}
        >
          {messages.length === 0 && !dataStream && <Greeting />}
          
          {messages.map((message) => (
            <View key={message.id}>
              <Message message={message} />
              <MessageActions message={message} />
            </View>
          ))}

          {status === 'submitted' && <ThinkingMessage />}
          
          {status === 'streaming' && dataStream && (
            <Message dataStream={dataStream} isLoading />
          )}
        </ScrollView>

          {/* Input */}
          <View style={styles.inputWrapper}>
            <MultimodalInput
              value={input}
              onChangeText={setInput}
              onSubmit={handleSubmit}
              onStop={stop}
              status={status}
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
  betaBadge: {
    backgroundColor: 'rgba(135, 206, 238, 0.2)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  betaText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#87CEEE',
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
  messagesContent: {
    flexGrow: 1,
    paddingVertical: 16,
  },
  inputWrapper: {
    padding: 16,
    paddingBottom: Platform.OS === 'ios' ? 8 : 16,
  },
});

