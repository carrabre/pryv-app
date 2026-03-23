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
  Modal,
  Pressable,
  Text,
  AppState,
  AppStateStatus,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useChatContext } from '@/providers/ChatProvider';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { Message } from '@/components/chat/Message';
import { ThinkingMessage } from '@/components/chat/ThinkingMessage';
import { MessageActions } from '@/components/chat/MessageActions';
import { MultimodalInput } from '@/components/chat/MultimodalInput';
import { Greeting } from '@/components/chat/Greeting';
import { ModelSelector } from '@/components/chat/ModelSelector';
import { PiiSettingsModal } from '@/components/chat/PiiSettingsModal';
import { PiiApprovalModal, type PiiPreviewKnobs } from '@/components/pii/PiiApprovalModal';
import { PryvLogo } from '@/components/PryvLogo';
import { ChatDrawer } from '@/components/ChatDrawer';
import { SettingsIcon, SunIcon, MoonIcon, MenuIcon, PlusIcon } from '@/components/icons';
import type { ModelId } from '@/constants/models';
import { DEFAULT_MODEL, supportsWebSearch, chatModels } from '@/constants/models';
import { buildTeeEnclaveUrl, MAX_PDF_PAGES } from '@/constants/api';
import type { PiiSettings } from '@/constants/pii';
import type { Attachment } from '@/utils/attachments';
import { getAttachmentPlaceholder } from '@/utils/attachmentPlaceholders';
import { hydrateContentWithPii, summarizePiiPlaceholders } from '@/utils/piiSegments';
import {
  attachWalletQueryAuth,
  buildAuthMessage,
  buildWalletAuthHeaders,
  generateUuid,
  ChatSDKError,
} from '@/utils/api';
import { piiPreview, piiApprove } from '@/lib/pii/client';
import type { PromptRequest, PromptRequestBase, PiiPreviewResponse } from '@/lib/pii/types';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import { usePiiSettings } from '@/hooks/usePiiSettings';
import type { ChatMessage as ChatHookMessage } from '@/hooks/useChat';
import { hapticLight } from '@/utils/haptics';
import { diagLog } from '@/utils/diagnostics';
import { shouldShowThinkingAnimation } from '@/utils/chatLoadingState';
import { dedupeMessagesById } from '@/utils/chatHydration';
import { shouldPreferAsyncPrompt } from '@/utils/chatRequestPolicy';
import { isRecoverableNdjsonTransportError } from '@/utils/ndjson';
import { hasPaidEntitlement } from '@/subscriptions/entitlement';
import type { PendingPromptRequest } from '@/utils/pendingPromptRequests';

const WALLET_RECONNECTING_MESSAGE =
  'Wallet reconnecting... you can keep typing; send unlocks automatically.';

interface PromptJobSnapshot {
  jobId: string;
  requestId: string;
  userId: string;
  chatId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | string;
  assistantMessageId?: string;
  output?:
    | {
        bytes?: number;
        preview?: string;
      }
    | string;
  error?:
    | {
        code?: string | null;
        message?: string | null;
      }
    | string
    | null;
  createdAt: number;
  updatedAt: number;
}

export default function ChatScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const scrollViewRef = useRef<ScrollView>(null);
  const shouldAutoScrollRef = useRef(true);
  const autoScrollPausedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const lastDistanceFromBottomRef = useRef(0);
  const lastStreamActivityAtRef = useRef<number>(0);
  const resumeGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamStartAtRef = useRef<number | null>(null);
  const firstStreamTokenLoggedRef = useRef(false);
  const thinkingVisibilityRef = useRef<boolean | null>(null);
  const {
    account,
    isAuthenticated,
    userHash,
    canSignAuthenticatedRequests,
    isWalletAutoConnecting,
  } = useAccount();
  const { subscription: subscriptionAccess } = useSubscriptionContext();
  const { colorScheme, setThemeMode } = useTheme();
  const chatIdRef = useRef<string | null>(null);
  const lastPromptTitleRef = useRef('New chat');
  const inFlightChatIdRef = useRef<string | null>(null);
  const inFlightUserMessageIdRef = useRef<string | null>(null);
  const inFlightStartedAtRef = useRef<number | null>(null);
  const resumeReconcileInProgressRef = useRef(false);
  const autoRecoveredRequestIdRef = useRef<string | null>(null);
  const chatSelectionInFlightRef = useRef<string | null>(null);
  const routeChatSelectionInFlightRef = useRef<string | null>(null);
  const lastHandledRouteChatIdRef = useRef<string | null>(null);
  const [input, setInput] = useState('');
  const [selectedModel, setSelectedModel] = useState<ModelId>(DEFAULT_MODEL);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [showPiiModal, setShowPiiModal] = useState(false);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessagePreview, setEditingMessagePreview] = useState<string | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [approvePreview, setApprovePreview] = useState<PiiPreviewResponse | null>(null);
  const [approveDraftReq, setApproveDraftReq] = useState<PromptRequestBase | null>(null);
  const [approveRequestId, setApproveRequestId] = useState<string | null>(null);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [approveAttachments, setApproveAttachments] = useState<Attachment[]>([]);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isSendingApproved, setIsSendingApproved] = useState(false);
  const [asyncPending, setAsyncPending] = useState(false);
  const isWalletReadyForChat = canSignAuthenticatedRequests;

  const buildPiiAuthPayload = useCallback(
    async (action: 'pii_preview' | 'pii_approve') => {
      const walletAddress = account?.address?.trim();
      if (!walletAddress) {
        throw new Error('Wallet address not available');
      }
      if (!account?.signMessage) {
        throw new Error('Wallet signing not available');
      }
      const authMessage = buildAuthMessage(action);
      const signature = await account.signMessage({ message: authMessage });
      return { walletAddress, authMessage, signature };
    },
    [account]
  );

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

  const {
    messages,
    status,
    dataStream,
    chatId,
    buildPromptRequest,
    sendPromptRequest,
    stop,
    loadChat,
    startNewChat,
    limitInfo,
    entitlementState,
    setMessages,
    streamingChatId,
    registerPendingTitle,
    inFlightRequestId,
    pendingRequestsReady,
    latestPendingRequest,
    trackPendingRequest,
    patchPendingRequest,
    clearPendingRequest,
    clearPendingRequestForChat,
    getPendingRequestForChat,
    markPendingRequestFailed,
  } = useChatContext();
  const statusRef = useRef(status);

  const {
    settings: piiSettings,
    isLoading: piiSettingsLoading,
    toggleSkipAll,
    toggleEntity,
    toggleRequireApproval,
    setSettings: setPiiSettings,
  } = usePiiSettings(userHash || undefined);
  const piiEnabled = !piiSettings.skipAll && piiSettings.entities.length > 0;
  const isAnotherChatStreaming = streamingChatId !== null && streamingChatId !== chatId;

  // Use global chat history context for fetching individual chats
  const appStateRef = useRef(AppState.currentState);
  const shouldRefreshOnActiveRef = useRef(false);
  const isStreamingRef = useRef(false);
  const uiStreamingRef = useRef(false);
  const backgroundAbortedRef = useRef(false);

  const [promptStatus, setPromptStatus] = useState<{ type: 'info' | 'success' | 'error'; message: string } | null>(null);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const hasActiveSubscription = hasPaidEntitlement(subscriptionAccess);
  const isSubscriptionBlocked =
    !hasActiveSubscription &&
    (Boolean(limitInfo?.limitReached) || entitlementState?.state === 'subscription_required');
  const shouldShowThinking = shouldShowThinkingAnimation({
    asyncPending,
    status,
    dataStream,
  });

  const resolvePromptJobErrorMessage = useCallback((snapshot: PromptJobSnapshot | null): string | null => {
    if (!snapshot) {
      return null;
    }

    if (typeof snapshot.error === 'string' && snapshot.error.trim()) {
      return snapshot.error;
    }

    if (
      snapshot.error &&
      typeof snapshot.error === 'object' &&
      typeof snapshot.error.message === 'string' &&
      snapshot.error.message.trim()
    ) {
      return snapshot.error.message;
    }

    return null;
  }, []);

  const resetApprovalState = useCallback(() => {
    setApprovePreview(null);
    setApproveDraftReq(null);
    setApproveRequestId(null);
    setApproveError(null);
    setApproveAttachments([]);
    setIsPreviewing(false);
    setIsApproving(false);
    setIsSendingApproved(false);
  }, []);

  const normalizedRouteChatId = useMemo(() => {
    const rawChatId = params?.chatId;
    if (typeof rawChatId === 'string') {
      const trimmed = rawChatId.trim();
      return trimmed || undefined;
    }
    if (Array.isArray(rawChatId) && typeof rawChatId[0] === 'string') {
      const trimmed = rawChatId[0].trim();
      return trimmed || undefined;
    }
    return undefined;
  }, [params?.chatId]);

  const closeApprovalModal = useCallback(() => {
    setApproveOpen(false);
    resetApprovalState();
  }, [resetApprovalState]);

  const handleDisableApprovalPreview = useCallback(() => {
    setPiiSettings({
      ...piiSettings,
      requireApproval: false,
    });
    closeApprovalModal();
  }, [closeApprovalModal, piiSettings, setPiiSettings]);

  const formatPiiError = useCallback((error: unknown) => {
    if (error instanceof ChatSDKError) {
      if (error.code === 'DRAFT_NOT_FOUND') {
        return 'Draft not found. Please re-preview and try again.';
      }
      if (error.code === 'DRAFT_EXPIRED') {
        return 'Draft expired. Please re-preview and approve again.';
      }
      if (error.code === 'offline:chat') {
        return 'You are offline. Check your connection and try again.';
      }
      if (error.code === 'network_error') {
        return 'Network error. Please try again.';
      }
      return error.cause || error.message;
    }
    if (error instanceof Error) {
      return error.message;
    }
    return 'Unexpected error. Please try again.';
  }, []);

  useEffect(() => {
    chatIdRef.current = chatId;
  }, [chatId]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    chatSelectionInFlightRef.current = null;
    routeChatSelectionInFlightRef.current = null;
    lastHandledRouteChatIdRef.current = null;
  }, [userHash]);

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

  const ensureAttachmentPrompt = useCallback(
    (content: string, draftReq: PromptRequestBase | null, attachments?: Attachment[]) => {
      if (content.trim().length > 0) {
        return content;
      }
      const hasImages = Boolean((draftReq as any)?.images?.length);
      const hasPdfs = Boolean((draftReq as any)?.pdfs?.length);
      const hasVideos = Boolean(attachments?.some((attachment) => attachment.type === 'video'));
      if (!hasImages && !hasPdfs && !hasVideos) {
        return content;
      }
      return getAttachmentPlaceholder({ hasImages, hasPdfs, hasVideos });
    },
    []
  );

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

  useEffect(() => {
    if (status === 'streaming') {
      if (streamStartAtRef.current === null) {
        streamStartAtRef.current = Date.now();
        firstStreamTokenLoggedRef.current = false;
        console.log('⏱️ [CHAT SCREEN] Streaming started');
      }
      return;
    }
    streamStartAtRef.current = null;
    firstStreamTokenLoggedRef.current = false;
  }, [status]);

  useEffect(() => {
    if (thinkingVisibilityRef.current === shouldShowThinking) {
      return;
    }
    thinkingVisibilityRef.current = shouldShowThinking;
    console.log('🧠 [CHAT SCREEN] ThinkingMessage visibility:', {
      visible: shouldShowThinking,
      status,
      contentLength: dataStream?.content?.length ?? 0,
      asyncPending,
    });
  }, [asyncPending, dataStream, shouldShowThinking, status]);

  // Log messages changes
  useEffect(() => {
    console.log('💬 [CHAT SCREEN] Messages updated, count:', messages.length);
  }, [messages]);

  // Log dataStream changes
  useEffect(() => {
    console.log('📊 [CHAT SCREEN] DataStream updated:', dataStream ? `Content length: ${dataStream.content.length}` : 'null');
    if (dataStream && !firstStreamTokenLoggedRef.current) {
      firstStreamTokenLoggedRef.current = true;
      const now = Date.now();
      const streamStartAt = streamStartAtRef.current;
      const submitStartedAt = inFlightStartedAtRef.current;
      console.log('💫 [CHAT SCREEN] First data received:', {
        contentLength: dataStream.content.length,
        msSinceStreaming: streamStartAt ? now - streamStartAt : null,
        msSinceSubmit: submitStartedAt ? now - submitStartedAt : null,
      });
    }
  }, [dataStream]);

  useEffect(() => {
    if (limitInfo?.limitReached) {
      console.log('🚫 [CHAT SCREEN] Usage blocked in read-only mode');
      setPromptStatus({
        type: 'error',
        message: 'Subscription required to send messages. View plans to continue.',
      });
    }
  }, [limitInfo]);

  useEffect(() => {
    if (!entitlementState) {
      return;
    }

    if (entitlementState.state === 'subscription_required') {
      setPromptStatus({
        type: 'error',
        message: 'Subscription required to send messages. View plans to continue.',
      });
      return;
    }

    if (entitlementState.state === 'subscription_check_failed') {
      setPromptStatus({
        type: 'error',
        message: 'We could not verify your subscription. Please retry in a moment.',
      });
    }
  }, [entitlementState]);

  useEffect(() => {
    if (!hasActiveSubscription) {
      return;
    }

    setShowUpgradeModal(false);
    setPromptStatus((current) => {
      if (!current) {
        return null;
      }

      return current.message.includes('Subscription required') ? null : current;
    });
  }, [hasActiveSubscription]);

  useEffect(() => {
    if (!selectedModelSupportsWebSearch && webSearchEnabled) {
      setWebSearchEnabled(false);
    }
  }, [selectedModelSupportsWebSearch, webSearchEnabled]);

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

  const getPreferredAsyncMode = useCallback(() => {
    return shouldPreferAsyncPrompt({
      appState: appStateRef.current,
      isDev: __DEV__,
      platformOs: Platform.OS,
    });
  }, []);

  const rememberPendingRequest = useCallback(
    async (request: {
      requestId: string;
      chatId: string;
      userMessageId: string;
      startedAt: number;
      requestMode: 'stream' | 'async';
      title?: string;
    }) => {
      if (!userHash) {
        return;
      }

      await trackPendingRequest({
        requestId: request.requestId,
        userId: userHash,
        chatId: request.chatId,
        userMessageId: request.userMessageId,
        startedAt: request.startedAt,
        status: request.requestMode === 'async' ? 'accepted' : 'submitted',
        requestMode: request.requestMode,
        title: request.title,
        retryCount: 0,
      });
    },
    [trackPendingRequest, userHash]
  );

  useEffect(() => {
    if (
      isWalletReadyForChat &&
      promptStatus?.message === WALLET_RECONNECTING_MESSAGE
    ) {
      setPromptStatus(null);
    }
  }, [isWalletReadyForChat, promptStatus]);

  const handleSubmit = async (attachments: Attachment[], webSearch: boolean) => {
    if (input.trim().length === 0 && attachments.length === 0) {
      console.log('⚠️ [CHAT SCREEN] Submit blocked - no input or attachments');
      return;
    }

    if (isSubscriptionBlocked) {
      console.warn('🚫 [CHAT SCREEN] Usage limit reached - blocking submission');
      setPromptStatus({
        type: 'error',
        message: 'Subscription required to send messages. View plans to continue.',
      });
      setShowUpgradeModal(true);
      return;
    }

    if (!isWalletReadyForChat) {
      console.warn('⚠️ [CHAT SCREEN] Submit blocked: wallet/auth not ready');
      setPromptStatus({
        type: 'info',
        message: WALLET_RECONNECTING_MESSAGE,
      });
      return;
    }

    const submittedChatId = chatId;
    const hasVideoAttachments = attachments.some((attachment) => attachment.type === 'video');
    const effectivePiiSettings = hasVideoAttachments
      ? {
          ...piiSettings,
          skipAll: true,
          requireApproval: false,
        }
      : piiSettings;
    const wasEditingMessageId = editingMessageId;
    const prompt = input;
    const optimisticTitle = buildChatTitle(prompt);
    lastPromptTitleRef.current = optimisticTitle;
    if (submittedChatId) {
      registerPendingTitle(submittedChatId, optimisticTitle);
      const now = Date.now();
      upsertLocalChat({
        id: submittedChatId,
        title: optimisticTitle,
        createdAt: now,
        updatedAt: now,
        isPlaceholder: true,
      });
    }
    // Hide edit banner as soon as we submit a new request
    if (editingMessageId) {
      setEditingMessageId(null);
      setEditingMessagePreview(null);
    }
    setInput('');

    console.log('📤 [CHAT SCREEN] Submitting message:', {
      model: selectedModel,
      attachments: attachments.length,
      webSearch,
    });
    if (hasVideoAttachments && (!piiSettings.skipAll || piiSettings.requireApproval)) {
      console.log('🛡️ [CHAT SCREEN] PII redaction disabled for video upload');
    }
    // setPromptStatus({
    //   type: 'info',
    //   message: piiSettings.requireApproval
    //     ? 'Preparing preview...'
    //     : 'Sending... keep streaming until response arrives',
    // });
    setAsyncPending(false);

    // Log web search details
    if (webSearch) {
      console.log('🌐 [CHAT SCREEN] Web search ENABLED for this query');
    }

    // Log attachment details
    if (attachments.length > 0) {
      console.log('📎 [CHAT SCREEN] Sending attachments:', attachments.length);
    }

    if (effectivePiiSettings.requireApproval) {
      const requestId = generateUuid();
      setApproveRequestId(requestId);
      setApproveOpen(true);
      setApprovePreview(null);
      setApproveError(null);
      setApproveAttachments(attachments);
      setIsPreviewing(true);

      try {
        const { promptPayload } = buildPromptRequest(prompt, {
          modelId: selectedModel,
          attachments,
          webSearch,
          piiSettings: effectivePiiSettings,
        });

        const skipAll = effectivePiiSettings.skipAll;
        const redactText = !skipAll;
        const redactImage = !skipAll;
        const redactPdf = !skipAll;
        const skipPiiRedaction = skipAll
          ? true
          : {
              text: !redactText,
              image: !redactImage,
              pdf: !redactPdf,
            };
        const defaultFaceMethod: 'auto' | 'opencv' = __DEV__ ? 'opencv' : 'auto';
        const defaultScoreThreshold = 0.5;

        const draftReq: PromptRequestBase = {
          ...(promptPayload as PromptRequestBase),
          noPiiRedaction: skipAll || !redactText,
          skipPiiRedaction,
          piiEntities: skipAll ? undefined : effectivePiiSettings.entities,
          piiConfig: {
            preview: {
              includeRedactedMedia: true,
            },
            image: {
              scoreThreshold: defaultScoreThreshold,
              faces: {
                blur: true,
                method: defaultFaceMethod,
                detectionStrength: 0.85,
                blurStrength: 0.9,
              },
            },
            pdf: {
              scoreThreshold: defaultScoreThreshold,
              maxPages: MAX_PDF_PAGES,
            },
          },
        };

        setApproveDraftReq(draftReq);

        const authPayload = await buildPiiAuthPayload('pii_preview');
        const preview = await piiPreview({ ...draftReq, ...authPayload }, { requestId });
        setApprovePreview(preview);
      } catch (error) {
        setApproveError(formatPiiError(error));
        setApproveOpen(true);
      } finally {
        setIsPreviewing(false);
      }
      return;
    }

    let submittedRequestId: string | null = null;

    try {
      const { promptPayload, userMessage } = buildPromptRequest(prompt, {
        modelId: selectedModel,
        attachments,
        webSearch,
        piiSettings: effectivePiiSettings,
      });
      const requestId = generateUuid();
      submittedRequestId = requestId;
      const preferAsync = getPreferredAsyncMode();
      await rememberPendingRequest({
        requestId,
        chatId: submittedChatId,
        userMessageId: userMessage.id,
        startedAt: userMessage.createdAt,
        requestMode: preferAsync ? 'async' : 'stream',
        title: optimisticTitle,
      });
      void diagLog('chat.submit', {
        chatId: submittedChatId,
        requestId,
        webSearchEnabled: webSearch,
        preferAsync,
      });
      inFlightChatIdRef.current = submittedChatId;
      inFlightUserMessageIdRef.current = userMessage.id;
      inFlightStartedAtRef.current = userMessage.createdAt;

      const result = await sendPromptRequest({
        promptPayload: promptPayload as PromptRequest,
        userMessage,
        requestId,
        preferAsync,
      });
      console.log('✅ [CHAT SCREEN] Message submitted successfully');
      if (wasEditingMessageId) {
        console.log('✏️ [CHAT SCREEN] Edited message re-sent, exiting edit mode');
        setEditingMessageId(null);
        setEditingMessagePreview(null);
      }
      if (result?.mode === 'async') {
        setAsyncPending(true);
        setPromptStatus({ type: 'info', message: 'Generating… you can background the app; we’ll sync when ready.' });
        // Start reconcile even while still active, since async mode won’t stream tokens.
        void reconcileChatAfterResume('async_accept');
      } else if (result?.mode === 'stream') {
        setAsyncPending(false);
        // setPromptStatus({
        //   type: 'success',
        //   message: `Chat ${submittedChatId} stored (status: ready)`,
        // });
      } else {
        const shouldKeepPending =
          resumeReconcileInProgressRef.current ||
          shouldRefreshOnActiveRef.current ||
          backgroundAbortedRef.current ||
          appStateRef.current !== 'active';
        if (shouldKeepPending) {
          setAsyncPending(true);
          void patchPendingRequest(requestId, { status: 'reconnecting' });
          void reconcileChatAfterResume('async_accept');
        } else {
          setAsyncPending(false);
          await clearPendingRequest(requestId);
        }
      }
    } catch (error) {
      console.error('❌ [CHAT SCREEN] Error submitting message:', error);
      const caughtError = error as { name?: string };
      const recoverableTransportError = isRecoverableNdjsonTransportError(error);
      if (caughtError?.name === 'AbortError') {
        setAsyncPending(false);
        if (submittedRequestId) {
          await clearPendingRequest(submittedRequestId);
        } else {
          await clearPendingRequestForChat(submittedChatId);
        }
      } else if (recoverableTransportError && submittedRequestId) {
        shouldRefreshOnActiveRef.current =
          shouldRefreshOnActiveRef.current || appStateRef.current !== 'active';
        backgroundAbortedRef.current =
          backgroundAbortedRef.current || appStateRef.current !== 'active';
        setAsyncPending(true);
        await patchPendingRequest(submittedRequestId, {
          status: 'reconnecting',
          lastError: error instanceof Error ? error.message : 'Transport interrupted',
        });
        setPromptStatus({
          type: 'info',
          message: 'Generating… you can background the app; we’ll sync when ready.',
        });
        void reconcileChatAfterResume('async_accept');
      } else if (submittedRequestId) {
        setAsyncPending(false);
        await markPendingRequestFailed(
          submittedRequestId,
          error instanceof Error ? error.message : 'Unknown error'
        );
        setPromptStatus({
          type: 'error',
          message: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
        });
      } else {
        setAsyncPending(false);
        setPromptStatus({
          type: 'error',
          message: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
        });
      }
    }
  };

  const handleRepreview = useCallback(
    async (nextSettings: PiiSettings, knobs: PiiPreviewKnobs, nextContent?: string) => {
      if (!approveDraftReq) {
        return;
      }

      const requestId = generateUuid();
      setApproveRequestId(requestId);

      setIsPreviewing(true);
      setApproveError(null);

      const skipPiiRedaction = nextSettings.skipAll
        ? true
        : {
            text: !knobs.redactText,
            image: !knobs.redactImage,
            pdf: !knobs.redactPdf,
          };
      const pdfMaxPages =
        (approveDraftReq as any)?.piiConfig?.pdf?.maxPages ?? MAX_PDF_PAGES;
      const faceMethod = __DEV__ ? 'opencv' : knobs.faceMethod;

      const baseContent =
        typeof nextContent === 'string'
          ? nextContent
          : (approveDraftReq as PromptRequestBase).message?.content ?? '';
      const resolvedContent = ensureAttachmentPrompt(baseContent, approveDraftReq, approveAttachments);
      const nextReq: PromptRequestBase = {
        ...(approveDraftReq as PromptRequestBase),
        message: {
          ...(approveDraftReq as PromptRequestBase).message,
          content: resolvedContent,
        },
        noPiiRedaction: nextSettings.skipAll || !knobs.redactText,
        skipPiiRedaction,
        piiEntities: nextSettings.skipAll ? undefined : nextSettings.entities,
        piiConfig: {
          preview: {
            includeRedactedMedia: knobs.includeRedactedMedia,
          },
          image: {
            scoreThreshold: knobs.scoreThreshold,
            faces: knobs.faceBlur
              ? {
                  blur: true,
                  method: faceMethod,
                  detectionStrength: knobs.faceDetectionStrength,
                  blurStrength: knobs.faceBlurStrength,
                }
              : { blur: false },
          },
          pdf: {
            scoreThreshold: knobs.scoreThreshold,
            maxPages: pdfMaxPages,
          },
        },
      };

      setApproveDraftReq(nextReq);

      try {
        const authPayload = await buildPiiAuthPayload('pii_preview');
        const preview = await piiPreview({ ...nextReq, ...authPayload }, { requestId });
        setApprovePreview(preview);
        setPiiSettings(nextSettings);
      } catch (error) {
        setApproveError(formatPiiError(error));
      } finally {
        setIsPreviewing(false);
      }
    },
    [approveAttachments, approveDraftReq, ensureAttachmentPrompt, formatPiiError, setPiiSettings]
  );

  const handleApproveAndSend = useCallback(
    async ({
      redactedPrompt,
      hydratedPrompt,
      piiParameters,
    }: {
      redactedPrompt: string;
      hydratedPrompt: string;
      piiParameters?: Record<string, string>;
    }) => {
      if (!isWalletReadyForChat) {
        setApproveError(WALLET_RECONNECTING_MESSAGE);
        setApproveOpen(true);
        return;
      }

      if (!approvePreview || !approveDraftReq) {
        return;
      }

      const submittedChatId = chatId;
      const requestId = approveRequestId || generateUuid();
      if (!approveRequestId) {
        setApproveRequestId(requestId);
      }

      setIsApproving(true);
      setApproveError(null);

      try {
        const authPayload = await buildPiiAuthPayload('pii_approve');
        const approval = await piiApprove(
          { draftId: approvePreview.draftId, clientDigest: approvePreview.draftDigest, ...authPayload },
          { requestId }
        );

        const resolvedContent = ensureAttachmentPrompt(hydratedPrompt, approveDraftReq, approveAttachments);
        const nextDraftReq: PromptRequestBase = {
          ...(approveDraftReq as PromptRequestBase),
          message: {
            ...approveDraftReq.message,
            content: resolvedContent,
          },
        };

        setApproveDraftReq(nextDraftReq);

        const promptReq: PromptRequest = {
          ...(nextDraftReq as PromptRequest),
          piiDraftId: approval.draftId,
          piiApprovalToken: approval.approvalToken,
        };

        const hasPiiParameters = Boolean(piiParameters && Object.keys(piiParameters).length > 0);
        const userMessage: ChatHookMessage = {
          id: nextDraftReq.message.id,
          role: 'user',
          content: redactedPrompt,
          createdAt: nextDraftReq.message.createdAt,
          attachments: approveAttachments.length > 0 ? approveAttachments : undefined,
          metadata: hasPiiParameters
            ? {
                piiParameters,
                piiRedactionCounts: summarizePiiPlaceholders(Object.keys(piiParameters || {})),
              }
            : undefined,
        };

        setIsSendingApproved(true);
        if (submittedChatId) {
          registerPendingTitle(submittedChatId, lastPromptTitleRef.current);
        }
        setApproveOpen(false);
        inFlightChatIdRef.current = submittedChatId;
        inFlightUserMessageIdRef.current = userMessage.id;
        inFlightStartedAtRef.current = userMessage.createdAt;

        const preferAsync = getPreferredAsyncMode();
        await rememberPendingRequest({
          requestId,
          chatId: submittedChatId,
          userMessageId: userMessage.id,
          startedAt: userMessage.createdAt,
          requestMode: preferAsync ? 'async' : 'stream',
          title: lastPromptTitleRef.current,
        });
        const result = await sendPromptRequest({
          promptPayload: promptReq,
          userMessage,
          requestId,
          preferAsync,
        });

        resetApprovalState();
        if (result?.mode === 'async') {
          setAsyncPending(true);
          setPromptStatus({ type: 'info', message: 'Generating… you can background the app; we’ll sync when ready.' });
          void reconcileChatAfterResume('async_accept');
        } else if (result?.mode === 'stream') {
          setAsyncPending(false);
        } else {
          const shouldKeepPending =
            resumeReconcileInProgressRef.current ||
            shouldRefreshOnActiveRef.current ||
            backgroundAbortedRef.current ||
            appStateRef.current !== 'active';
          if (shouldKeepPending) {
            setAsyncPending(true);
            void patchPendingRequest(requestId, { status: 'reconnecting' });
            void reconcileChatAfterResume('async_accept');
          } else {
            setAsyncPending(false);
            await clearPendingRequest(requestId);
          }
        }
      } catch (error) {
        const caughtError = error as { name?: string };
        const recoverableTransportError = isRecoverableNdjsonTransportError(error);
        if (caughtError?.name === 'AbortError') {
          setAsyncPending(false);
          await clearPendingRequest(requestId);
        } else if (recoverableTransportError) {
          shouldRefreshOnActiveRef.current =
            shouldRefreshOnActiveRef.current || appStateRef.current !== 'active';
          backgroundAbortedRef.current =
            backgroundAbortedRef.current || appStateRef.current !== 'active';
          setAsyncPending(true);
          await patchPendingRequest(requestId, {
            status: 'reconnecting',
            lastError: error instanceof Error ? error.message : 'Transport interrupted',
          });
          setPromptStatus({
            type: 'info',
            message: 'Generating… you can background the app; we’ll sync when ready.',
          });
          void reconcileChatAfterResume('async_accept');
        } else {
          setAsyncPending(false);
          await markPendingRequestFailed(
            requestId,
            error instanceof Error ? error.message : 'Unknown error'
          );
          setApproveError(formatPiiError(error));
          setApproveOpen(true);
        }
      } finally {
        setIsApproving(false);
        setIsSendingApproved(false);
      }
    },
    [
      isWalletReadyForChat,
      approveAttachments,
      approveDraftReq,
      approvePreview,
      approveRequestId,
      chatId,
      ensureAttachmentPrompt,
      formatPiiError,
      registerPendingTitle,
      resetApprovalState,
      sendPromptRequest,
      getPreferredAsyncMode,
    ]
  );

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
    [setMessages, status, stop, setPromptStatus, setShowScrollToBottom]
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
      const hydratedMessages = chatData.messages.map((msg) => {
        const baseMessage = {
          id: msg.id,
          role: msg.role as 'user' | 'assistant',
          content: msg.content ?? '',
          createdAt: msg.createdAt,
          attachments: msg.attachments,
        };

        if (baseMessage.role === 'user' && replacements) {
          return {
            ...baseMessage,
            metadata: {
              piiParameters: replacements,
            },
          };
        }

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

      return dedupeMessagesById(hydratedMessages);
    },
    [
      cacheChatPiiParameters,
      cacheMessagePiiSegments,
      getCachedChatPiiParameters,
      getCachedMessagePiiSegments,
    ]
  );

  const applyFetchedChatData = useCallback(
    (
      targetChatId: string,
      chatData: { messages?: any[]; piiParameters?: Record<string, string>; title?: string } | null
    ) => {
      if (!chatData) {
        return false;
      }

      if (chatData?.piiParameters) {
        cacheChatPiiParameters(targetChatId, chatData.piiParameters);
      }
      const formattedMessages = mapApiMessagesToChatMessages(targetChatId, chatData);
      if (chatData?.title) {
        updateLocalChatTitle(targetChatId, chatData.title);
      }

      loadChat(targetChatId, formattedMessages);
      if (formattedMessages.length > 0) {
        syncHistoryWithMessages(targetChatId, formattedMessages, chatData?.title);
      }
      return true;
    },
    [
      cacheChatPiiParameters,
      loadChat,
      mapApiMessagesToChatMessages,
      syncHistoryWithMessages,
      updateLocalChatTitle,
    ]
  );

  const buildPromptReadRequest = useCallback(
    async (path: string, searchParams?: Record<string, string | undefined>) => {
      const url = buildTeeEnclaveUrl(path);
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const requestUrl = new URL(url);
      Object.entries(searchParams || {}).forEach(([key, value]) => {
        if (typeof value === 'string' && value.trim()) {
          requestUrl.searchParams.set(key, value);
        }
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const resolvedWalletAddress = account?.address?.trim();
      if (resolvedWalletAddress && account?.signMessage) {
        try {
          const authMessage = buildAuthMessage('prompt_job_read');
          const signature = await account.signMessage({ message: authMessage });
          attachWalletQueryAuth(requestUrl, resolvedWalletAddress, authMessage, signature);
          Object.assign(
            headers,
            buildWalletAuthHeaders(
              resolvedWalletAddress,
              authMessage,
              signature
            ) as Record<string, string>
          );
        } catch (error) {
          console.warn('⚠️ [CHAT SCREEN] Prompt job auth fallback to unsigned request');
        }
      }

      return {
        url: requestUrl.toString(),
        headers,
      };
    },
    [account]
  );

  const fetchPromptJob = useCallback(
    async (jobIdValue: string): Promise<PromptJobSnapshot | null> => {
      const normalizedJobId = String(jobIdValue || '').trim();
      if (!normalizedJobId || !userHash) {
        return null;
      }

      const requestId = generateUuid();
      const { url, headers } = await buildPromptReadRequest(
        `/jobs/${encodeURIComponent(normalizedJobId)}`,
        { userId: userHash }
      );
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          ...headers,
          'X-Request-Id': requestId,
        },
      });
      if (res.status === 404) {
        return null;
      }

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Failed to load prompt job (${res.status})`);
      }

      return JSON.parse(text) as PromptJobSnapshot;
    },
    [buildPromptReadRequest, userHash]
  );

  const lookupPromptJobByRequestId = useCallback(
    async (requestIdValue: string): Promise<PromptJobSnapshot | null> => {
      const normalizedRequestId = String(requestIdValue || '').trim();
      if (!normalizedRequestId || !userHash) {
        return null;
      }

      const requestId = generateUuid();
      const { url, headers } = await buildPromptReadRequest(
        '/jobs',
        {
          requestId: normalizedRequestId,
          userId: userHash,
        }
      );
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          ...headers,
          'X-Request-Id': requestId,
        },
      });
      if (res.status === 404) {
        return null;
      }

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Failed to load prompt job (${res.status})`);
      }

      return JSON.parse(text) as PromptJobSnapshot;
    },
    [buildPromptReadRequest, userHash]
  );

  const selectChatById = useCallback(async (selectedChatId: string, options?: { respectStreamingGuard?: boolean }) => {
    console.log('🔄 [CHAT SCREEN] Loading chat:', selectedChatId);
    if (!userHash) return false;
    setPromptStatus(null);

    const currentChatId = chatIdRef.current;
    const currentStatus = statusRef.current;
    if (currentChatId === selectedChatId) {
      return true;
    }

    if (chatSelectionInFlightRef.current === selectedChatId) {
      return false;
    }

    // Avoid switching chats while a response is in-flight; this can orphan the stream.
    if (
      options?.respectStreamingGuard &&
      (currentStatus === 'streaming' || currentStatus === 'submitted') &&
      selectedChatId !== currentChatId
    ) {
      setPromptStatus({
        type: 'info',
        message: 'Finish or stop the current response before switching chats.',
      });
      return false;
    }

    chatSelectionInFlightRef.current = selectedChatId;
    try {
      const chatData = await fetchChat(userHash, selectedChatId);
      return applyFetchedChatData(selectedChatId, chatData);
    } finally {
      if (chatSelectionInFlightRef.current === selectedChatId) {
        chatSelectionInFlightRef.current = null;
      }
    }
  }, [applyFetchedChatData, fetchChat, userHash]);

  const handleSelectChat = useCallback((selectedChatId: string) => {
    void selectChatById(selectedChatId, { respectStreamingGuard: true });
  }, [selectChatById]);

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
    setAsyncPending(false);
    void clearPendingRequestForChat(chatId);
  };

  const reconcileChatAfterResume = useCallback(async (
    trigger: 'resume' | 'async_accept' = 'resume',
    options?: { silent?: boolean }
  ) => {
    if (!userHash || !chatId) {
      return;
    }
    if (resumeReconcileInProgressRef.current) {
      return;
    }

    const trackedRequest =
      getPendingRequestForChat(chatId, { includeFailed: true }) ||
      (latestPendingRequest?.chatId === chatId ? latestPendingRequest : undefined);
    if (!trackedRequest) {
      return;
    }

    if (trackedRequest.status === 'failed') {
      setAsyncPending(false);
      setPromptStatus({
        type: 'error',
        message: trackedRequest.lastError || 'The previous request failed. Please try again.',
      });
      await clearPendingRequest(trackedRequest.requestId);
      return;
    }

    const anchorChatId = trackedRequest.chatId || inFlightChatIdRef.current;
    const anchorMessageId = trackedRequest.userMessageId || inFlightUserMessageIdRef.current;
    const anchorStartedAt = trackedRequest.startedAt || inFlightStartedAtRef.current;
    const requestId = trackedRequest.requestId || inFlightRequestId || generateUuid();

    console.log('🧭 [CHAT SCREEN] Resume reconcile anchors:', {
      anchorChatId,
      anchorMessageId,
      anchorStartedAt,
      currentChatId: chatId,
      jobId: trackedRequest.jobId,
    });

    if (anchorChatId && anchorChatId !== chatId) {
      // User navigated to a different chat; don't reconcile the wrong one.
      return;
    }

    const silent = options?.silent === true;

    resumeReconcileInProgressRef.current = true;
    if (!silent) {
      setAsyncPending(true);
    }
    await patchPendingRequest(trackedRequest.requestId, {
      status: 'reconnecting',
      retryCount: (trackedRequest.retryCount || 0) + 1,
    });
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const hasAssistantAfterAnchor = (messages: any[] | undefined | null): boolean => {
      const list = Array.isArray(messages) ? messages : [];
      if (list.length === 0) return false;

      if (anchorMessageId) {
        const anchorIdx = list.findIndex((m) => m?.id === anchorMessageId);
        if (anchorIdx >= 0) {
          return list
            .slice(anchorIdx + 1)
            .some(
              (m) =>
                (m?.role === 'assistant' || m?.role === 'Assistant') &&
                typeof m?.content === 'string' &&
                m.content.trim().length > 0
            );
        }
      }

      if (typeof anchorStartedAt === 'number' && anchorStartedAt > 0) {
        return list.some((m) => {
          if (!(m?.role === 'assistant' || m?.role === 'Assistant')) return false;
          const createdAt = typeof m?.createdAt === 'number' ? m.createdAt : 0;
          return createdAt >= anchorStartedAt && typeof m?.content === 'string' && m.content.trim().length > 0;
        });
      }

      // Fallback: any assistant message exists.
      return list.some(
        (m) =>
          (m?.role === 'assistant' || m?.role === 'Assistant') &&
          typeof m?.content === 'string' &&
          m.content.trim().length > 0
      );
    };

    try {
      if (!silent) {
        setPromptStatus({
          type: 'info',
          message: 'Generating…',
        });
      }

      let resolvedTrackedRequest: PendingPromptRequest = trackedRequest;
      let jobSnapshot: PromptJobSnapshot | null = null;

      if (!resolvedTrackedRequest.jobId) {
        const recoveredJob = await lookupPromptJobByRequestId(resolvedTrackedRequest.requestId);
        if (recoveredJob) {
          resolvedTrackedRequest = {
            ...resolvedTrackedRequest,
            jobId: recoveredJob.jobId,
            assistantMessageId:
              recoveredJob.assistantMessageId || resolvedTrackedRequest.assistantMessageId,
          };
          await patchPendingRequest(resolvedTrackedRequest.requestId, {
            jobId: recoveredJob.jobId,
            assistantMessageId:
              recoveredJob.assistantMessageId || resolvedTrackedRequest.assistantMessageId,
          });
          jobSnapshot = recoveredJob;
        }
      }

      if (!jobSnapshot && resolvedTrackedRequest.jobId) {
        jobSnapshot = await fetchPromptJob(resolvedTrackedRequest.jobId);
      }

      if (jobSnapshot?.assistantMessageId) {
        resolvedTrackedRequest = {
          ...resolvedTrackedRequest,
          assistantMessageId: jobSnapshot.assistantMessageId,
        };
        await patchPendingRequest(resolvedTrackedRequest.requestId, {
          assistantMessageId: jobSnapshot.assistantMessageId,
          jobId: jobSnapshot.jobId,
        });
      }

      if (jobSnapshot?.status === 'failed') {
        const failureMessage =
          resolvePromptJobErrorMessage(jobSnapshot) || 'Request failed on the server.';
        await markPendingRequestFailed(resolvedTrackedRequest.requestId, failureMessage);
        setAsyncPending(false);
        setPromptStatus({ type: 'error', message: failureMessage });
        return;
      }

      if (jobSnapshot?.status === 'completed') {
        const chatData = await fetchChat(userHash, chatId);
        if (hasAssistantAfterAnchor(chatData?.messages)) {
          applyFetchedChatData(chatId, chatData);
          await refreshHistory();
          await clearPendingRequest(resolvedTrackedRequest.requestId);
          setAsyncPending(false);
          setPromptStatus(null);
          return;
        }
      }

      // Backend-recommended minimum working flow:
      // Poll GET /chat until assistant appears, with backoff, up to 240s.
      const startedAt = Date.now();
      const maxWaitMs = 240000; // aligns with PROMPT_JOB_MAX_RUNTIME_MS in backend
      const fastWindowMs = 20000;

      let attempt = 0;
      while (Date.now() - startedAt < maxWaitMs) {
        // Poll cadence:
        // - first ~20s: every 1–2s
        // - then: every 3–5s
        const elapsed = Date.now() - startedAt;
        const inFastWindow = elapsed < fastWindowMs;
        const nextDelay =
          (inFastWindow ? 1000 : 3000) +
          Math.floor(Math.random() * (inFastWindow ? 1000 : 2000));

        const chatData = await fetchChat(userHash, chatId);
        if (!chatData?.messages || chatData.messages.length === 0) {
          attempt += 1;
          await sleep(nextDelay);
          continue;
        }

        const hasAssistant = hasAssistantAfterAnchor(chatData.messages);

        if (!hasAssistant) {
          console.log('🕰️ [CHAT SCREEN] Resume reconcile: assistant not persisted yet', {
            chatId,
            messageCount: chatData.messages.length,
          });
          void diagLog('chat.resume.chat_poll', {
            chatId,
            requestId,
            attempt,
            elapsedMs: elapsed,
            messageCount: chatData.messages.length,
          });
          attempt += 1;
          await sleep(nextDelay);
          continue;
        }

        applyFetchedChatData(chatId, chatData);
        await refreshHistory();
        await clearPendingRequest(resolvedTrackedRequest.requestId);
        setAsyncPending(false);
        setPromptStatus(null);
        return;
      }

      // Timed out: clear the sticky loading state but keep the chat usable.
      setAsyncPending(false);
      await patchPendingRequest(resolvedTrackedRequest.requestId, {
        status: 'reconnecting',
        lastError: 'Timed out while waiting for the server response.',
      });
      if (!silent) {
        setPromptStatus({ type: 'info', message: 'Still generating — reopen the chat to retry sync.' });
      }
    } catch (error) {
      console.error('❌ [CHAT SCREEN] Error reconciling chat after resume:', error);
      setAsyncPending(false);
      await patchPendingRequest(trackedRequest.requestId, {
        status: 'reconnecting',
        lastError: error instanceof Error ? error.message : 'Resume failed',
      });
      if (!silent) {
        setPromptStatus({
          type: 'info',
          message: 'Connection interrupted — we’ll retry when you return.',
        });
      }
    } finally {
      resumeReconcileInProgressRef.current = false;
    }
  }, [
    applyFetchedChatData,
    chatId,
    clearPendingRequest,
    fetchChat,
    fetchPromptJob,
    getPendingRequestForChat,
    latestPendingRequest,
    lookupPromptJobByRequestId,
    markPendingRequestFailed,
    patchPendingRequest,
    refreshHistory,
    resolvePromptJobErrorMessage,
    userHash,
  ]);

  useEffect(() => {
    if (!pendingRequestsReady || !userHash) {
      return;
    }

    const pendingRequest =
      getPendingRequestForChat(chatId, { includeFailed: true }) ||
      (latestPendingRequest?.chatId === chatId ? latestPendingRequest : null);
    if (!pendingRequest) {
      return;
    }

    if (normalizedRouteChatId && normalizedRouteChatId !== pendingRequest.chatId) {
      return;
    }

    if (appStateRef.current === 'active' && inFlightRequestId === pendingRequest.requestId) {
      return;
    }

    // Do not auto-select or auto-recover another chat on cold launch.
    // Recovery begins only once the affected chat is actually open.
    if (pendingRequest.chatId !== chatId) {
      return;
    }

    if (autoRecoveredRequestIdRef.current === pendingRequest.requestId) {
      return;
    }

    autoRecoveredRequestIdRef.current = pendingRequest.requestId;
    void reconcileChatAfterResume('resume', { silent: true });
  }, [
    chatId,
    getPendingRequestForChat,
    latestPendingRequest,
    normalizedRouteChatId,
    pendingRequestsReady,
    reconcileChatAfterResume,
    status,
    userHash,
    inFlightRequestId,
  ]);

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
      applyFetchedChatData(chatId, chatData);
    } catch (error) {
      console.error('❌ [CHAT SCREEN] Error refreshing chat on resume:', error);
    } finally {
      shouldRefreshOnActiveRef.current = false;
    }
  }, [applyFetchedChatData, chatId, fetchChat, refreshHistory, userHash]);

  useEffect(() => {
    const currentStreaming = status === 'streaming' || status === 'submitted';
    isStreamingRef.current = currentStreaming;
    uiStreamingRef.current =
      currentStreaming || (streamingChatId !== null && streamingChatId === chatId);

    const appIsActive = appStateRef.current === 'active';
    if (!currentStreaming && shouldRefreshOnActiveRef.current && appIsActive) {
      console.log('✅ [CHAT SCREEN] Stream finished while active; running deferred refresh');
      shouldRefreshOnActiveRef.current = false;
      refreshActiveChat();
    }
  }, [chatId, refreshActiveChat, status, streamingChatId]);

  useEffect(() => {
    if (status === 'streaming' || status === 'submitted') {
      lastStreamActivityAtRef.current = Date.now();
      return;
    }

    if (dataStream) {
      lastStreamActivityAtRef.current = Date.now();
    }
  }, [dataStream, status]);

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextAppState;

      void diagLog('chat.appstate', {
        previousState,
        nextAppState,
        status,
        isStreaming: isStreamingRef.current,
        uiStreaming: uiStreamingRef.current,
        chatId,
      });

      if ((nextAppState === 'background' || nextAppState === 'inactive') && isStreamingRef.current) {
        // IMPORTANT: Do NOT explicitly abort here.
        // iOS may suspend networking; explicitly aborting tends to cancel server work.
        // Instead, mark that we should reconcile on foreground.
        backgroundAbortedRef.current = true;
        shouldRefreshOnActiveRef.current = true;
      }

      const returningToActive =
        nextAppState === 'active' && (previousState === 'background' || previousState === 'inactive');

      if (returningToActive) {
        const pendingRequest = getPendingRequestForChat(chatId, { includeFailed: true });

        // If we intentionally aborted due to backgrounding, immediately reconcile.
        if (backgroundAbortedRef.current) {
          backgroundAbortedRef.current = false;
          void diagLog('chat.resume.reconcile_trigger', { reason: 'background_aborted', chatId, status });
          reconcileChatAfterResume('resume');
          return;
        }
        // If the UI still thinks we're streaming, iOS likely suspended the stream.
        // Reconcile from server state even if we missed the background flag (race conditions).
        if (uiStreamingRef.current) {
          shouldRefreshOnActiveRef.current = false;
          // No delay-based “fix”: reconcile immediately on foreground.
          void diagLog('chat.resume.reconcile_trigger', { reason: 'ui_streaming', chatId, status });
          reconcileChatAfterResume('resume');
          return;
        }

        if (pendingRequest) {
          void diagLog('chat.resume.reconcile_trigger', {
            reason: 'pending_request',
            chatId,
            status,
            requestId: pendingRequest.requestId,
          });
          reconcileChatAfterResume('resume');
        }
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
      if (resumeGraceTimerRef.current) {
        clearTimeout(resumeGraceTimerRef.current);
        resumeGraceTimerRef.current = null;
      }
    };
  }, [chatId, getPendingRequestForChat, reconcileChatAfterResume, status]);

  // Allow push/deeplink to select a chat directly: /chat?chatId=...
  useEffect(() => {
    if (!normalizedRouteChatId) {
      routeChatSelectionInFlightRef.current = null;
      lastHandledRouteChatIdRef.current = null;
      return;
    }
    if (!userHash) return;
    if (lastHandledRouteChatIdRef.current === normalizedRouteChatId) {
      return;
    }
    if (routeChatSelectionInFlightRef.current === normalizedRouteChatId) {
      return;
    }
    if (chatIdRef.current === normalizedRouteChatId) {
      lastHandledRouteChatIdRef.current = normalizedRouteChatId;
      return;
    }

    routeChatSelectionInFlightRef.current = normalizedRouteChatId;
    void selectChatById(normalizedRouteChatId, { respectStreamingGuard: true })
      .then((didSelectChat) => {
        if (didSelectChat) {
          lastHandledRouteChatIdRef.current = normalizedRouteChatId;
        }
      })
      .finally(() => {
        if (routeChatSelectionInFlightRef.current === normalizedRouteChatId) {
          routeChatSelectionInFlightRef.current = null;
        }
      });
  }, [normalizedRouteChatId, selectChatById, status, userHash]);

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
            {shouldShowThinking && <ThinkingMessage />}
            
            {/* Show streaming message once we have data */}
            {status === 'streaming' && dataStream && dataStream.content && (
              <Message dataStream={dataStream} />
            )}
          </ScrollView>
          {promptStatus && (
            <Text
              style={[
                styles.promptStatusText,
                {
                  color:
                    promptStatus.type === 'error'
                      ? destructive
                      : promptStatus.type === 'success'
                      ? brandBlue
                      : subtleText,
                },
              ]}
            >
              {promptStatus.message}
            </Text>
          )}
          {isSubscriptionBlocked && (
            <View style={[styles.subscriptionBanner, { backgroundColor: card, borderColor: border }]}>
              <Text style={[styles.subscriptionBannerText, { color: subtleText }]}>
                You can browse chats, but sending new messages requires an active subscription.
              </Text>
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  router.push('/subscription');
                }}
                style={[styles.subscriptionBannerButton, { backgroundColor: brandBlue }]}
              >
                <Text style={styles.subscriptionBannerButtonText}>View Plans</Text>
              </TouchableOpacity>
            </View>
          )}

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
            {isAuthenticated && isWalletAutoConnecting && !isWalletReadyForChat ? (
              <Text style={[styles.walletReconnectText, { color: subtleText }]}>
                {WALLET_RECONNECTING_MESSAGE}
              </Text>
            ) : null}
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
              disabled={
                !isAuthenticated || isAnotherChatStreaming
              }
              sendDisabled={!isWalletReadyForChat}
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

        <PiiApprovalModal
          visible={approveOpen}
          onClose={closeApprovalModal}
          onDontShowAgain={handleDisableApprovalPreview}
          preview={approvePreview}
          draftReq={approveDraftReq}
          piiSettings={piiSettings}
          isPreviewing={isPreviewing}
          isApproving={isApproving}
          isSending={isSendingApproved}
          errorMessage={approveError}
          onRepreview={handleRepreview}
          onApproveAndSend={handleApproveAndSend}
        />

        <PiiSettingsModal
          visible={showPiiModal}
          onClose={() => setShowPiiModal(false)}
          settings={piiSettings}
          toggleSkipAll={toggleSkipAll}
          toggleEntity={toggleEntity}
          toggleRequireApproval={toggleRequireApproval}
        />

        <Modal
          visible={showUpgradeModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowUpgradeModal(false)}
        >
          <Pressable style={styles.upgradeModalOverlay} onPress={() => setShowUpgradeModal(false)}>
            <Pressable
              onPress={(event) => event.stopPropagation()}
              style={[styles.upgradeModalContent, { backgroundColor: card, borderColor: border }]}
            >
              <Text style={[styles.upgradeModalTitle, { color: text }]}>Subscription required</Text>
              <Text style={[styles.upgradeModalDescription, { color: subtleText }]}>
                You can type and review your prompt, but sending messages requires an active subscription.
              </Text>
              <View style={styles.upgradeModalActions}>
                <TouchableOpacity
                  style={[styles.upgradeModalButtonSecondary, { borderColor: border }]}
                  onPress={() => setShowUpgradeModal(false)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.upgradeModalButtonSecondaryText, { color: text }]}>Not now</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.upgradeModalButtonPrimary, { backgroundColor: brandBlue }]}
                  onPress={() => {
                    setShowUpgradeModal(false);
                    router.push('/subscription');
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={styles.upgradeModalButtonPrimaryText}>View Plans</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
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
  walletReconnectText: {
    marginBottom: 12,
    fontSize: 12,
    textAlign: 'center',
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
  promptStatusText: {
    marginTop: 8,
    fontSize: 12,
    textAlign: 'center',
  },
  subscriptionBanner: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 10,
  },
  subscriptionBannerText: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  subscriptionBannerButton: {
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  subscriptionBannerButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  upgradeModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  upgradeModalContent: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  upgradeModalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  upgradeModalDescription: {
    fontSize: 14,
    lineHeight: 20,
  },
  upgradeModalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  upgradeModalButtonSecondary: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  upgradeModalButtonSecondaryText: {
    fontSize: 13,
    fontWeight: '600',
  },
  upgradeModalButtonPrimary: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  upgradeModalButtonPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
