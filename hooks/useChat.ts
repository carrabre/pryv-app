/**
 * Chat Hook
 * Manages chat messages and streaming
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import { streamNdjson } from '@/utils/ndjson';
import { buildTeeEnclaveUrl } from '@/constants/api';
import { buildApiHeaders, generateId } from '@/utils/api';
import type { ModelId } from '@/constants/models';
import type { Attachment } from '@/utils/attachments';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  attachments?: Attachment[];
}

export type ChatStatus = 'ready' | 'submitted' | 'streaming' | 'error';

export interface StreamData {
  messageId: string;
  content: string;
}

export interface UseChatOptions {
  id?: string;
  userId?: string;
  isNewChat?: boolean;
  onFinish?: (message: ChatMessage) => void;
}

export interface UseChatReturn {
  messages: ChatMessage[];
  status: ChatStatus;
  dataStream: StreamData | null;
  chatId: string;
  askAi: (
    prompt: string,
    options?: {
      modelId?: ModelId;
      attachments?: Attachment[];
      webSearch?: boolean;
    }
  ) => Promise<void>;
  stop: () => void;
  reload: () => void;
  setMessages: (messages: ChatMessage[]) => void;
  loadChat: (newChatId: string, messages: ChatMessage[]) => void;
  startNewChat: () => void;
}

export function useChat({
  id,
  userId,
  isNewChat = false,
  onFinish,
}: UseChatOptions = {}): UseChatReturn {
  const [chatId, setChatId] = useState<string>(id || generateId());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('ready');
  const [dataStream, setDataStream] = useState<StreamData | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastPromptRef = useRef<string>('');

  // Log userId initialization
  useEffect(() => {
    console.log('🔑 [CHAT HOOK] User ID (hashed):', userId || 'Not set');
  }, [userId]);

  const askAi = useCallback(
    async (
      prompt: string,
      options: {
        modelId?: ModelId;
        attachments?: Attachment[];
        webSearch?: boolean;
      } = {}
    ) => {
      const { modelId = 'gpt-5', attachments = [], webSearch = false } = options;

      console.log('🚀 [CHAT] Starting chat request:', {
        prompt: prompt.substring(0, 100) + (prompt.length > 100 ? '...' : ''),
        modelId,
        attachmentsCount: attachments.length,
        webSearch,
        userId,
      });

      // Create user message
      const userMessage: ChatMessage = {
        id: generateId(),
        role: 'user',
        content: prompt,
        createdAt: Date.now(),
        attachments: attachments.length > 0 ? attachments : undefined,
      };

      console.log('📝 [CHAT] User message created:', userMessage.id);

      // Add user message to state
      setMessages((prev) => [...prev, userMessage]);
      setStatus('submitted');
      lastPromptRef.current = prompt;

      // Prepare payload
      const promptPayload = {
        context: '',
        message: userMessage,
        modelId,
        userId: userId || '',
        chatId: chatId,
        noSave: false,
        noPiiRedaction: false,
        webSearch,
        urls: [],
        attachments: attachments.map((a) => ({
          name: a.name,
          type: a.type,
          dataUrl: a.dataUrl,
        })),
      };

      const controller = new AbortController();
      controllerRef.current = controller;

      try {
        const promptUrl = buildTeeEnclaveUrl('/prompt');
        if (!promptUrl) {
          console.error('❌ [CHAT] TEE enclave URL not configured');
          throw new Error('TEE enclave URL not configured');
        }

        console.log('🌐 [CHAT] Sending request to:', promptUrl);
        console.log('📦 [CHAT] Payload:', JSON.stringify(promptPayload, null, 2));

        // Start streaming
        setStatus('streaming');
        const streamId = generateId();
        let streamContent = '';
        console.log('🔄 [CHAT] Starting stream, ID:', streamId);

        const ndjsonStream = streamNdjson(promptUrl, {
          method: 'POST',
          headers: buildApiHeaders(userId),
          body: JSON.stringify(promptPayload),
          signal: controller.signal,
        });

        for await (const obj of ndjsonStream) {
          console.log('🔄 [CHAT] Processing stream object:', Object.keys(obj));
          
          if (obj.w) {
            // Word tokens streaming
            const words = obj.w.join('');
            streamContent += words;
            console.log('💬 [CHAT] Streaming words:', words, '- Total length:', streamContent.length);
            const newStream = {
              messageId: streamId,
              content: streamContent,
            };
            console.log('📊 [CHAT] Setting dataStream:', newStream);
            setDataStream(newStream);
          } else if (obj.complete && obj.assistantMessage) {
            // Final complete message
            console.log('✅ [CHAT] Stream complete! Message:', obj.assistantMessage.content.substring(0, 100) + '...');
            const assistantMessage: ChatMessage = {
              id: obj.assistantMessage.id || generateId(),
              role: 'assistant',
              content: obj.assistantMessage.content,
              createdAt: obj.assistantMessage.createdAt || Date.now(),
            };

            setMessages((prev) => [...prev, assistantMessage]);
            setDataStream(null);
            setStatus('ready');
            console.log('🎉 [CHAT] Chat complete, status: ready');

            if (onFinish) {
              onFinish(assistantMessage);
            }
            return;
          } else if (obj.error) {
            // Error handling
            console.error('❌ [CHAT] Stream error:', obj.error);
            setStatus('error');
            setDataStream(null);
            return;
          }
        }

        // If we get here without a complete message, finalize the stream
        if (streamContent) {
          const assistantMessage: ChatMessage = {
            id: streamId,
            role: 'assistant',
            content: streamContent,
            createdAt: Date.now(),
          };
          setMessages((prev) => [...prev, assistantMessage]);
          setDataStream(null);
          if (onFinish) {
            onFinish(assistantMessage);
          }
        }
        setStatus('ready');
      } catch (error: any) {
        if (error.name === 'AbortError') {
          console.log('Request aborted');
          setStatus('ready');
        } else {
          console.error('Chat error:', error);
          setStatus('error');
        }
        setDataStream(null);
      }
    },
    [userId, id, onFinish]
  );

  const stop = useCallback(() => {
    controllerRef.current?.abort();
    setStatus('ready');
    setDataStream(null);
  }, []);

  const reload = useCallback(() => {
    if (lastPromptRef.current) {
      askAi(lastPromptRef.current);
    }
  }, [askAi]);

  const loadChat = useCallback((newChatId: string, newMessages: ChatMessage[]) => {
    console.log('📂 [CHAT] Loading chat:', newChatId, 'with', newMessages.length, 'messages');
    setChatId(newChatId);
    setMessages(newMessages);
    setStatus('ready');
    setDataStream(null);
  }, []);

  const startNewChat = useCallback(() => {
    console.log('✨ [CHAT] Starting new chat');
    const newId = generateId();
    setChatId(newId);
    setMessages([]);
    setStatus('ready');
    setDataStream(null);
  }, []);

  return {
    messages,
    status,
    dataStream,
    chatId,
    askAi,
    stop,
    reload,
    setMessages,
    loadChat,
    startNewChat,
  };
}

