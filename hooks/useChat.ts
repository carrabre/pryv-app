/**
 * Chat Hook
 * Manages chat messages and streaming
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import { streamNdjson } from '@/utils/ndjson';
import { buildTeeEnclaveUrl } from '@/constants/api';
import { buildApiHeaders, generateId } from '@/utils/api';
import type { ModelId } from '@/constants/models';
import { getModel, isVisionModel, supportsPdf, supportsWebSearch as modelSupportsWebSearch, ensureVisionModel } from '@/constants/models';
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

export interface UsageLimitInfo {
  limitReached: boolean;
  daysUntilReset?: number;
  timeUntilReset?: number;
  tier?: string;
  usdLeftInPeriod?: number;
  usdSpentInPeriod?: number;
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
  limitInfo: UsageLimitInfo | null;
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
  clearLimitInfo: () => void;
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
  const [limitInfo, setLimitInfo] = useState<UsageLimitInfo | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastPromptRef = useRef<string>('');

  const clearLimitInfo = useCallback(() => {
    setLimitInfo(null);
  }, []);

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

      if (limitInfo?.limitReached) {
        console.warn('🚫 [CHAT] Usage limit reached, blocking new prompt submission');
        throw new Error('Usage limit reached');
      }

      // CRITICAL: Don't allow sending prompts until you have a valid userId
      if (!userId || userId.length < 10) {
        console.error('❌ [CHAT] Cannot send prompt: userId not ready', userId);
        console.error('❌ [CHAT] userId length:', userId?.length || 0);
        throw new Error('Cannot send prompt: userId not ready');
      }

      console.log('🚀 [CHAT] Starting chat request:', {
        prompt: prompt.substring(0, 100) + (prompt.length > 100 ? '...' : ''),
        modelId,
        attachmentsCount: attachments.length,
        webSearch,
        userId,
      });

      // Log web search configuration
      if (webSearch) {
        console.log('🌐 [CHAT] Web search is ENABLED');
        console.log('🌐 [CHAT] Backend will search the web before responding');
      }

      // Log detailed attachment information
      if (attachments.length > 0) {
        console.log('📎 [CHAT] Processing attachments:', attachments.length);
        attachments.forEach((attachment, index) => {
          console.log(`📎 [CHAT] Attachment ${index + 1}:`, {
            name: attachment.name,
            type: attachment.type,
            mimeType: attachment.mimeType,
            size: attachment.size,
            dataUrlLength: attachment.dataUrl?.length || 0,
            isImage: attachment.type === 'image',
            isPdf: attachment.type === 'pdf',
          });
          
          // For images, log the data URL structure
          if (attachment.type === 'image' && attachment.dataUrl) {
            const dataUrlParts = attachment.dataUrl.split(',');
            console.log(`🖼️ [CHAT] Image ${index + 1} data URL:`, {
              header: dataUrlParts[0],
              dataLength: dataUrlParts[1]?.length || 0,
              preview: dataUrlParts[1]?.substring(0, 50) + '...',
            });
          }
        });
      }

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
      console.log('⏳ [CHAT] Status set to SUBMITTED - loading animation should appear');
      lastPromptRef.current = prompt;

      // Auto-switch model based on attachment capabilities
      const hasImages = attachments.some((a) => a.type === 'image');
      const hasPdfs = attachments.some((a) => a.type === 'pdf');

      let effectiveModelId = modelId;

      // Auto-switch for images (vision required)
      if (hasImages && !isVisionModel(modelId)) {
        effectiveModelId = ensureVisionModel(modelId);
        console.log(`🔄 [CHAT] Auto-switched to ${getModel(effectiveModelId).name} for image support`);
      }

      // Auto-switch for PDFs (PDF support required)
      if (hasPdfs && !supportsPdf(effectiveModelId)) {
        effectiveModelId = 'claude-sonnet-4-5'; // Best PDF support
        console.log(`🔄 [CHAT] Auto-switched to ${getModel(effectiveModelId).name} for PDF support`);
      }

      // Auto-switch for web search (web search support required)
      if (webSearch && !modelSupportsWebSearch(effectiveModelId)) {
        effectiveModelId = 'gpt-5'; // Default web search model
        console.log(`🔄 [CHAT] Auto-switched to ${getModel(effectiveModelId).name} for web search support`);
      }

      // Get model information using effective model ID
      const model = getModel(effectiveModelId);

      // Separate attachments by type and format correctly
      const imageAttachments = attachments
        .filter((a) => a.type === 'image')
        .map((a) => ({
          url: a.dataUrl,
          detail: 'auto' as const,
        }));

      const pdfAttachments = attachments
        .filter((a) => a.type === 'pdf')
        .map((a) => ({
          base64: a.dataUrl.split(',')[1] || a.dataUrl, // Extract base64 only
          fileName: a.name,
        }));

      // Prepare payload with correct structure
      const promptPayload = {
        context: '',
        message: userMessage,
        modelId: effectiveModelId, // Use effective model after auto-switching
        provider: model.provider, // REQUIRED by backend
        userId: userId || '',
        chatId: chatId,
        noSave: false,
        noPiiRedaction: false,
        tools: webSearch ? [{ type: 'web_search' }] : undefined,
        urls: [], // For future Gemini URL grounding
        images: imageAttachments.length > 0 ? imageAttachments : undefined,
        pdfs: pdfAttachments.length > 0 ? pdfAttachments : undefined,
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
        
        // Log payload with truncated data URLs for readability
        const payloadForLogging = {
          ...promptPayload,
          images: promptPayload.images?.map((img) => ({
            urlLength: img.url?.length || 0,
            detail: img.detail,
          })),
          pdfs: promptPayload.pdfs?.map((pdf) => ({
            base64Length: pdf.base64?.length || 0,
            fileName: pdf.fileName,
          })),
        };
        console.log('📦 [CHAT] Payload structure:', JSON.stringify(payloadForLogging, null, 2));
        
        // Log specific flags
        console.log('📦 [CHAT] Payload flags:', {
          provider: promptPayload.provider,
          hasWebSearch: !!promptPayload.tools,
          hasImages: !!promptPayload.images && promptPayload.images.length > 0,
          hasPdfs: !!promptPayload.pdfs && promptPayload.pdfs.length > 0,
          imageCount: promptPayload.images?.length || 0,
          pdfCount: promptPayload.pdfs?.length || 0,
          noSave: promptPayload.noSave,
          noPiiRedaction: promptPayload.noPiiRedaction,
        });

        // Small delay to ensure React renders the 'submitted' state first
        // This shows the loading animation before streaming starts
        await new Promise(resolve => setTimeout(resolve, 100));
        
        // Start streaming
        console.log('🚀 [CHAT] Status changing to STREAMING');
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
            const words = obj.w.join(' ');
            streamContent += (streamContent ? ' ' : '') + words;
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
          } else if (typeof obj.limit_reached !== 'undefined') {
            // Usage limit notification
            const usageLimit: UsageLimitInfo = {
              limitReached: !!obj.limit_reached,
              daysUntilReset:
                obj.daysUntilReset ?? obj.days_until_reset ?? undefined,
              timeUntilReset:
                obj.timeUntilReset ?? obj.time_until_reset ?? undefined,
              tier: obj.tier ?? undefined,
              usdLeftInPeriod:
                obj.usdLeftInPeriod ?? obj.usd_left_in_period ?? undefined,
              usdSpentInPeriod:
                obj.usdSpentInPeriod ?? obj.usd_spent_in_period ?? undefined,
            };
            console.warn('🚫 [CHAT] Usage limit reached:', usageLimit);
            setLimitInfo(usageLimit);
            setDataStream(null);
            setStatus('ready');
            break;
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
    [userId, id, onFinish, limitInfo]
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
    limitInfo,
    askAi,
    stop,
    reload,
    setMessages,
    loadChat,
    startNewChat,
    clearLimitInfo,
  };
}
