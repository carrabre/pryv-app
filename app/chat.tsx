/**
 * Chat Screen
 * Main chat interface with messages and input
 */

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import * as FileSystem from 'expo-file-system';
import {
  View,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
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
import { Gpt54ThinkingSelector } from '@/components/chat/Gpt54ThinkingSelector';
import { PiiSettingsModal } from '@/components/chat/PiiSettingsModal';
import { ChatDrawer, type ChatDrawerPanel } from '@/components/ChatDrawer';
import { AuthSheet } from '@/components/AuthSheet';
import { ChevronDownIcon, LockIcon, SunIcon, MoonIcon, MenuIcon } from '@/components/icons';
import type { ModelId } from '@/constants/models';
import { DEFAULT_MODEL, supportsWebSearch, chatModels } from '@/constants/models';
import { buildTeeEnclaveUrl, MAX_PDF_PAGES, TEE_ENCLAVE_URL } from '@/constants/api';
import { DEFAULT_PII_SETTINGS, type PiiEntity, type PiiSettings } from '@/constants/pii';
import {
  buildReasoningConfig,
  getGpt54ReasoningEffort,
  DEFAULT_GPT_5_4_REASONING_EFFORT,
  type Gpt54ReasoningEffort,
} from '@/lib/ai/reasoning';
import type { Attachment } from '@/utils/attachments';
import { getAttachmentPlaceholder } from '@/utils/attachmentPlaceholders';
import { hydrateContentWithPii, summarizePiiPlaceholders } from '@/utils/piiSegments';
import { getPiiPreviewParameters, getPiiPreviewText } from '@/utils/piiPreview';
import {
  buildApiHeaders,
  buildAuthMessage,
  buildWalletAuthHeaders,
  generateUuid,
  ChatSDKError,
} from '@/utils/api';
import { piiPreview, piiApprove } from '@/lib/pii/client';
import { buildPiiTextConfig } from '@/lib/pii/textEngine';
import type {
  PiiPreviewKnobs,
  PromptRequest,
  PromptRequestBase,
  PiiPreviewResponse,
} from '@/lib/pii/types';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import { usePiiSettings } from '@/hooks/usePiiSettings';
import type { ChatMessage as ChatHookMessage } from '@/hooks/useChat';
import { hapticLight } from '@/utils/haptics';
import { shouldShowThinkingAnimation } from '@/utils/chatLoadingState';
import { dedupeMessagesById } from '@/utils/chatHydration';
import { isRecoverableNdjsonTransportError } from '@/utils/ndjson';
import { shouldPreferAsyncPrompt } from '@/utils/chatRequestPolicy';
import {
  getPromptFailureMessage,
  normalizePromptFailure,
  type PromptFailureInfo,
  type PromptJobSnapshotLike,
} from '@/utils/promptFailure';
import {
  createPromptResultEncryption,
  decryptPromptOutboxEnvelope,
  encryptPromptOutboxEnvelope,
} from '@/lib/chat/encryptedV2';
import { resolveMobileChatReadAuthState } from '@/lib/chat/authReadiness';
import { hasPaidEntitlement } from '@/subscriptions/entitlement';
import type { PendingPromptRequest } from '@/utils/pendingPromptRequests';
import {
  clearQueuedPromptForChat,
  getQueuedPromptAttachmentIssues,
  loadQueuedPromptForChat,
  saveQueuedPromptForChat,
  type QueuedPromptDraft,
} from '@/utils/queuedPrompts';

const WALLET_RECONNECTING_MESSAGE =
  'Wallet reconnecting... you can keep typing; send unlocks automatically.';
const SUBSCRIPTION_CHECKING_MESSAGE =
  'Checking your subscription status. Please wait a moment.';
const INTERRUPTED_PROMPT_MESSAGE = 'Connection interrupted. Please retry.';

interface InlinePiiPreviewState {
  preview: PiiPreviewResponse | null;
  draftReq: PromptRequestBase | null;
  requestId: string | null;
  isPreviewing: boolean;
  isApproving: boolean;
  isSending: boolean;
  errorMessage: string | null;
}

const DEFAULT_PII_PREVIEW_KNOBS: PiiPreviewKnobs = {
  includeRedactedMedia: true,
  redactText: true,
  redactImage: true,
  redactPdf: true,
  redactCsv: true,
  scoreThreshold: 0.5,
  faceBlur: true,
  faceMethod: __DEV__ ? 'opencv' : 'auto',
  faceDetectionStrength: 0.85,
  faceBlurStrength: 0.9,
};
const CSV_PREVIEW_MAX_ROWS = 10;
const CSV_PREVIEW_MAX_COLUMNS = 5;
const DEBUG_PROMPT_TRIGGER_FILENAME = 'pryv-debug-prompt.json';
const DEBUG_PROMPT_RESULT_FILENAME = 'pryv-debug-prompt-result.json';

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
    hasResolvedAuth,
    canSignAuthenticatedRequests,
    isWalletAutoConnecting,
  } = useAccount();
  const {
    subscription: subscriptionAccess,
    checking: isSubscriptionChecking,
    isLoading: isSubscriptionLoading,
  } = useSubscriptionContext();
  const { colorScheme, setThemeMode } = useTheme();
  const chatIdRef = useRef<string | null>(null);
  const lastPromptTitleRef = useRef('New chat');
  const inFlightChatIdRef = useRef<string | null>(null);
  const inFlightUserMessageIdRef = useRef<string | null>(null);
  const inFlightStartedAtRef = useRef<number | null>(null);
  const resumeReconcileInProgressRef = useRef(false);
  const pendingRecoveryInProgressRef = useRef(false);
  const autoRecoveredRequestIdRef = useRef<string | null>(null);
  const chatSelectionInFlightRef = useRef<string | null>(null);
  const routeChatSelectionInFlightRef = useRef<string | null>(null);
  const lastHandledRouteChatIdRef = useRef<string | null>(null);
  const [input, setInput] = useState('');
  const [draftAttachments, setDraftAttachments] = useState<Attachment[]>([]);
  const [selectedModel, setSelectedModel] = useState<ModelId>(DEFAULT_MODEL);
  const [selectedReasoningEffort, setSelectedReasoningEffort] =
    useState<Gpt54ReasoningEffort>(DEFAULT_GPT_5_4_REASONING_EFFORT);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerPanel, setDrawerPanel] = useState<ChatDrawerPanel>('history');
  const [showPiiModal, setShowPiiModal] = useState(false);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessagePreview, setEditingMessagePreview] = useState<string | null>(null);
  const [inlinePreviewState, setInlinePreviewState] = useState<InlinePiiPreviewState | null>(null);
  const [asyncPending, setAsyncPending] = useState(false);
  const [queuedPrompt, setQueuedPrompt] = useState<QueuedPromptDraft | null>(null);
  const [chatLineage, setChatLineage] = useState<{
    parentChatId: string | null;
    branchedFromMessageId: string | null;
  } | null>(null);
  const isWalletReadyForChat = canSignAuthenticatedRequests;
  const queuedAutoDispatchKeyRef = useRef<string | null>(null);
  const debugPromptDispatchKeyRef = useRef<string | null>(null);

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

  const canvas = useThemeColor({}, 'canvas');
  const text = useThemeColor({}, 'text');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const subtleText = useThemeColor({}, 'textSecondary');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const brandBlueStrong = useThemeColor({}, 'brandBlueStrong');
  const bottomOverlay = useThemeColor({}, 'bottomOverlay');
  const destructive = useThemeColor({}, 'destructive');

  const {
    fetchChat,
    refreshHistory,
    encryptedChatV2Enabled,
    upsertLocalChat,
    updateLocalChatTitle,
    cacheChatPiiParameters,
    cacheMessagePiiSegments,
    getCachedChatPiiParameters,
    getCachedMessagePiiSegments,
    saveEncryptedChatSnapshot,
  } = useChatHistoryContext();
  const chatReadAuthDecision = useMemo(
    () =>
      resolveMobileChatReadAuthState({
        encryptedChatV2Enabled,
        walletAddress: account?.address,
        hasSigner: Boolean(account?.signMessage),
        hasResolvedAuth: hasResolvedAuth !== false,
        isAuthenticated: Boolean(isAuthenticated),
        isWalletAutoConnecting: Boolean(isWalletAutoConnecting),
        canSignAuthenticatedRequests: Boolean(canSignAuthenticatedRequests),
      }),
    [
      account?.address,
      account?.signMessage,
      canSignAuthenticatedRequests,
      encryptedChatV2Enabled,
      hasResolvedAuth,
      isAuthenticated,
      isWalletAutoConnecting,
    ]
  );
  const chatReadAuthDecisionRef = useRef(chatReadAuthDecision);
  chatReadAuthDecisionRef.current = chatReadAuthDecision;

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
    pendingRequestsReady,
    pendingStorageError,
    latestPendingRequest,
    trackPendingRequest,
    patchPendingRequest,
    clearPendingRequest,
    clearPendingRequestForChat,
    getPendingRequestForChat,
    markPendingRequestFailed,
    resumePendingRequest,
  } = useChatContext();
  const statusRef = useRef(status);

  const {
    settings: piiSettings,
    isLoading: piiSettingsLoading,
    toggleSkipAll,
    toggleEntity,
    setSettings: setPiiSettings,
  } = usePiiSettings(userHash || undefined);
  const piiEnabled = !piiSettings.skipAll && piiSettings.entities.length > 0;
  const isAnotherChatStreaming = streamingChatId !== null && streamingChatId !== chatId;

  // Use global chat history context for fetching individual chats
  const appStateRef = useRef(AppState.currentState);
  const isStreamingRef = useRef(false);
  const uiStreamingRef = useRef(false);
  const backgroundAbortedRef = useRef(false);

  const [promptStatus, setPromptStatus] = useState<{ type: 'info' | 'success' | 'error'; message: string } | null>(null);
  const hasSubscriptionSnapshot = subscriptionAccess !== null && subscriptionAccess !== undefined;
  const hasActiveSubscription = hasPaidEntitlement(subscriptionAccess);
  const isSubscriptionGatePending =
    isAuthenticated &&
    isWalletReadyForChat &&
    !hasSubscriptionSnapshot &&
    (isSubscriptionChecking || isSubscriptionLoading);
  const requiresPaidPlanToSend =
    isAuthenticated &&
    !isSubscriptionGatePending &&
    !hasActiveSubscription;
  const isSubscriptionBlocked =
    requiresPaidPlanToSend ||
    (!hasActiveSubscription &&
      (Boolean(limitInfo?.limitReached) ||
        entitlementState?.state === 'subscription_required'));
  const shouldShowThinking = shouldShowThinkingAnimation({
    asyncPending,
    status,
    dataStream,
  });

  const getPromptPreferAsync = useCallback(
    () =>
      shouldPreferAsyncPrompt({
        appState: appStateRef.current,
        isDev: __DEV__,
        platformOs: Platform.OS,
        teeEnclaveUrl: TEE_ENCLAVE_URL,
      }),
    []
  );

  const resetInlinePreviewState = useCallback(() => {
    setInlinePreviewState(null);
  }, []);

  const openSubscriptionPaywall = useCallback(
    (message = 'Subscription required to send messages. View plans to continue.') => {
      setPromptStatus({
        type: 'error',
        message,
      });
      setDrawerPanel('subscription');
      setIsDrawerOpen(true);
    },
    []
  );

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

  const normalizedRoutePanel = useMemo(() => {
    const rawPanel = params?.panel;
    const value = typeof rawPanel === 'string' ? rawPanel : Array.isArray(rawPanel) ? rawPanel[0] : undefined;
    if (value === 'history' || value === 'account' || value === 'subscription') {
      return value as ChatDrawerPanel;
    }
    return undefined;
  }, [params?.panel]);

  const normalizedRouteOverlay = useMemo(() => {
    const rawOverlay = params?.overlay;
    const value = typeof rawOverlay === 'string' ? rawOverlay : Array.isArray(rawOverlay) ? rawOverlay[0] : undefined;
    return value;
  }, [params?.overlay]);

  const normalizedDebugPrompt = useMemo(() => {
    if (!__DEV__) {
      return undefined;
    }
    const rawDebugPrompt = params?.debugPrompt;
    const value =
      typeof rawDebugPrompt === 'string'
        ? rawDebugPrompt
        : Array.isArray(rawDebugPrompt)
          ? rawDebugPrompt[0]
          : undefined;
    const trimmed = value?.trim();
    return trimmed || undefined;
  }, [params?.debugPrompt]);

  const normalizedDebugPromptNonce = useMemo(() => {
    if (!__DEV__) {
      return undefined;
    }
    const rawNonce = params?.debugPromptNonce;
    const value =
      typeof rawNonce === 'string'
        ? rawNonce
        : Array.isArray(rawNonce)
          ? rawNonce[0]
          : undefined;
    const trimmed = value?.trim();
    return trimmed || undefined;
  }, [params?.debugPromptNonce]);

  const clearShellRouteParams = useCallback(() => {
    if (normalizedRouteChatId) {
      router.replace({
        pathname: '/chat',
        params: { chatId: normalizedRouteChatId },
      });
      return;
    }
    router.replace('/chat');
  }, [normalizedRouteChatId, router]);

  const handleHideInlinePreview = useCallback((draftText: string) => {
    setInput(draftText);
    resetInlinePreviewState();
  }, [resetInlinePreviewState]);

  const invalidateInlinePreview = useCallback(() => {
    setInlinePreviewState((current) => (current ? null : current));
  }, []);

  const getEffectivePiiSettings = useCallback(
    (attachments: Attachment[]) => {
      const hasVideoAttachments = attachments.some((attachment) => attachment.type === 'video');
      if (!hasVideoAttachments) {
        return piiSettings;
      }
      return {
        ...piiSettings,
        skipAll: true,
      };
    },
    [piiSettings]
  );

  const buildPreviewDraftRequest = useCallback(
    (
      prompt: string,
      attachments: Attachment[],
      webSearch: boolean,
      modelId: ModelId,
      reasoningEffort: Gpt54ReasoningEffort,
      effectivePiiSettings: PiiSettings,
      knobs: PiiPreviewKnobs
    ) => {
      const { promptPayload } = buildPromptRequest(prompt, {
        modelId,
        reasoning: buildReasoningConfig(modelId, reasoningEffort),
        attachments,
        webSearch,
        piiSettings: effectivePiiSettings,
      });

      const skipAll = effectivePiiSettings.skipAll;
      const normalizedEntities = skipAll ? [] : effectivePiiSettings.entities;
      const textConfig = buildPiiTextConfig(!skipAll && knobs.redactText);

      const draftReq: PromptRequestBase = {
        ...(promptPayload as PromptRequestBase),
        noPiiRedaction: skipAll,
        skipPiiRedaction: skipAll
          ? true
          : {
              text: !knobs.redactText,
              image: !knobs.redactImage,
              pdf: !knobs.redactPdf,
              csv: !knobs.redactCsv,
            },
        piiEntities: skipAll ? undefined : normalizedEntities,
        piiConfig: {
          preview: {
            includeRedactedMedia: knobs.includeRedactedMedia,
          },
          analysis: {
            scoreThreshold: knobs.scoreThreshold,
          },
          ...(textConfig ? { text: textConfig } : {}),
          image: {
            enabled: knobs.redactImage,
            entities: normalizedEntities,
            scoreThreshold: knobs.scoreThreshold,
            faces: {
              blur: knobs.faceBlur,
              method: knobs.faceMethod,
              detectionStrength: knobs.faceDetectionStrength,
              blurStrength: knobs.faceBlurStrength,
            },
          },
          pdf: {
            enabled: knobs.redactPdf,
            entities: normalizedEntities,
            scoreThreshold: knobs.scoreThreshold,
            maxPages: MAX_PDF_PAGES,
          },
          csv: {
            enabled: knobs.redactCsv,
            scoreThreshold: knobs.scoreThreshold,
            maxRowsPreview: CSV_PREVIEW_MAX_ROWS,
            maxColumnsPreview: CSV_PREVIEW_MAX_COLUMNS,
          },
        },
      };

      return draftReq;
    },
    [buildPromptRequest]
  );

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

  const isInterruptedPromptFailure = useCallback(
    (
      failure?: Partial<PromptFailureInfo> | null,
      fallback?: string
    ) => getPromptFailureMessage(failure, fallback || '') === INTERRUPTED_PROMPT_MESSAGE,
    []
  );

  const markPendingRequestRecovering = useCallback(
    async (
      requestId: string,
      options?: { jobId?: string; showMessage?: boolean }
    ) => {
      setAsyncPending(true);
      if (options?.showMessage === false) {
        setPromptStatus(null);
      } else {
        setPromptStatus({
          type: 'info',
          message: 'Generating…',
        });
      }

      const patch: Partial<PendingPromptRequest> = {
        status: 'reconnecting',
      };
      if (options?.jobId) {
        patch.jobId = options.jobId;
      }

      await patchPendingRequest(requestId, patch);
    },
    [patchPendingRequest]
  );

  useEffect(() => {
    if (pendingStorageError) setPromptStatus({ type: 'error', message: pendingStorageError });
  }, [pendingStorageError]);

  const presentPromptFailure = useCallback(
    (failure: PromptFailureInfo) => {
      if (isInterruptedPromptFailure(failure, failure.userMessage)) {
        setAsyncPending(true);
        setPromptStatus(null);
        return;
      }

      setAsyncPending(false);
      setPromptStatus({
        type: 'error',
        message: failure.userMessage,
      });
    },
    [isInterruptedPromptFailure]
  );

  const failPendingPrompt = useCallback(
    async (
      requestId: string,
      options?: {
        error?: unknown;
        snapshot?: PromptJobSnapshotLike | null;
        jobId?: string;
        fallbackUserMessage?: string;
      }
    ) => {
      const failure = normalizePromptFailure({
        error: options?.error,
        snapshot: options?.snapshot,
        requestId,
        jobId: options?.jobId,
        fallbackUserMessage: options?.fallbackUserMessage,
      });
      if (isInterruptedPromptFailure(failure, options?.fallbackUserMessage)) {
        await markPendingRequestRecovering(requestId, {
          jobId: options?.jobId || failure.jobId,
          showMessage: false,
        });
        return failure;
      }

      await markPendingRequestFailed(requestId, failure);
      presentPromptFailure(failure);
      return failure;
    },
    [
      isInterruptedPromptFailure,
      markPendingRequestFailed,
      markPendingRequestRecovering,
      presentPromptFailure,
    ]
  );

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
      const hasCsvs = Boolean((draftReq as any)?.csvs?.length);
      const hasVideos = Boolean(attachments?.some((attachment) => attachment.type === 'video'));
      if (!hasImages && !hasPdfs && !hasCsvs && !hasVideos) {
        return content;
      }
      return getAttachmentPlaceholder({ hasImages, hasPdfs, hasCsvs, hasVideos });
    },
    []
  );

  const deriveTitleFromMessages = useCallback(
    (chatMessages: { role: 'user' | 'assistant'; content: string }[]) => {
      const firstUserMessage = chatMessages.find((msg) => msg.role === 'user' && msg.content?.trim());
      return buildChatTitle(firstUserMessage?.content);
    },
    [buildChatTitle]
  );

  const syncHistoryWithMessages = useCallback(
    (
      targetChatId: string,
      formattedMessages: { role: 'user' | 'assistant'; content: string; createdAt: number }[],
      explicitTitle?: string
    ) => {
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
  }, [status]);

  useEffect(() => {
    if (status === 'streaming') {
      if (streamStartAtRef.current === null) {
        streamStartAtRef.current = Date.now();
        firstStreamTokenLoggedRef.current = false;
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
  }, [asyncPending, dataStream, shouldShowThinking, status]);

  // Log messages changes
  useEffect(() => {
  }, [messages]);

  // Log dataStream changes
  useEffect(() => {
    if (dataStream && !firstStreamTokenLoggedRef.current) {
      firstStreamTokenLoggedRef.current = true;
      const now = Date.now();
      const streamStartAt = streamStartAtRef.current;
      const submitStartedAt = inFlightStartedAtRef.current;
    }
  }, [dataStream]);

  useEffect(() => {
    if (limitInfo?.limitReached) {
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
      openSubscriptionPaywall();
      return;
    }

    if (entitlementState.state === 'subscription_check_failed') {
      setPromptStatus({
        type: 'error',
        message: 'We could not verify your subscription. Please retry in a moment.',
      });
    }
  }, [entitlementState, openSubscriptionPaywall]);

  useEffect(() => {
    if (!hasActiveSubscription) {
      return;
    }

    setPromptStatus((current) => {
      if (!current) {
        return null;
      }

      return current.message.includes('Subscription required') ? null : current;
    });
  }, [hasActiveSubscription]);

  useEffect(() => {
    if (!selectedModelSupportsWebSearch && webSearchEnabled) {
      invalidateInlinePreview();
      setWebSearchEnabled(false);
    }
  }, [invalidateInlinePreview, selectedModelSupportsWebSearch, webSearchEnabled]);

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

  const rememberPendingRequest = useCallback(
    async (request: {
      requestId: string;
      chatId: string;
      userMessageId: string;
      startedAt: number;
      requestMode: 'stream' | 'async';
      resultEncryptionKey?: string;
      replayPromptPayload?: Record<string, unknown>;
      replayUserMessage?: Record<string, unknown>;
      replayEnvelope?: PendingPromptRequest['replayEnvelope'];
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
        resultEncryptionKey: request.resultEncryptionKey,
        replayPromptPayload: request.replayPromptPayload,
        replayUserMessage: request.replayUserMessage,
        replayEnvelope: request.replayEnvelope,
        title: request.title,
        retryCount: 0,
      });
    },
    [trackPendingRequest, userHash]
  );

  const buildPendingReplay = useCallback(
    (
      promptPayload: PromptRequest,
      userMessage: ChatHookMessage,
      resultEncryptionKey?: string
    ): Pick<
      PendingPromptRequest,
      'replayPromptPayload' | 'replayUserMessage' | 'replayEnvelope'
    > => {
      const replay = { promptPayload, userMessage };
      if (encryptedChatV2Enabled) {
        if (!resultEncryptionKey) {
          return {};
        }
        try {
          return {
            replayEnvelope: encryptPromptOutboxEnvelope(replay, resultEncryptionKey),
          };
        } catch {
          return {};
        }
      }

      return {
        replayPromptPayload: promptPayload as unknown as Record<string, unknown>,
        replayUserMessage: userMessage as unknown as Record<string, unknown>,
      };
    },
    [encryptedChatV2Enabled]
  );

  const readPendingReplay = useCallback((pendingRequest: PendingPromptRequest) => {
    if (pendingRequest.replayEnvelope && pendingRequest.resultEncryptionKey) {
      try {
        return decryptPromptOutboxEnvelope<{
          promptPayload: PromptRequest;
          userMessage: ChatHookMessage;
        }>(pendingRequest.replayEnvelope, pendingRequest.resultEncryptionKey);
      } catch {
        return null;
      }
    }

    if (pendingRequest.replayPromptPayload && pendingRequest.replayUserMessage) {
      return {
        promptPayload: pendingRequest.replayPromptPayload as unknown as PromptRequest,
        userMessage: pendingRequest.replayUserMessage as unknown as ChatHookMessage,
      };
    }

    return null;
  }, []);

  const handleAsyncAcceptedPrompt = useCallback(
    async (request: {
      requestId: string;
      chatId: string;
      jobId?: string;
      assistantMessageId?: string;
      userMessageId?: string;
      startedAt?: number;
      resultEncryptionKey?: string;
    }) => {
      await patchPendingRequest(request.requestId, {
        status: 'accepted',
        requestMode: 'async',
        jobId: request.jobId,
        assistantMessageId: request.assistantMessageId,
      });
      setAsyncPending(true);
      setPromptStatus({
        type: 'info',
        message: 'Generating…',
      });

      console.info('[Prompt] async accepted; resume requested', {
        requestId: request.requestId,
        chatId: request.chatId,
        jobId: request.jobId,
      });

      if (appStateRef.current !== 'active') {
        console.info('[Prompt] async resume deferred; app inactive', {
          requestId: request.requestId,
          chatId: request.chatId,
          jobId: request.jobId,
        });
        return;
      }

      autoRecoveredRequestIdRef.current = request.requestId;
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const startedAt = Date.now();
      const maxWaitMs = 240000;
      let resumeJobId = request.jobId;

      while (Date.now() - startedAt < maxWaitMs && appStateRef.current === 'active') {
        const resumeResult = await resumePendingRequest({
          requestId: request.requestId,
          chatId: request.chatId,
          jobId: resumeJobId,
          assistantMessageId: request.assistantMessageId,
          userMessageId: request.userMessageId,
          startedAt: request.startedAt,
          resultEncryptionKey: request.resultEncryptionKey,
        });

        resumeJobId = resumeResult.jobId || resumeJobId;
        console.info('[Prompt] async resume result', {
          requestId: request.requestId,
          chatId: request.chatId,
          jobId: resumeJobId,
          kind: resumeResult.kind,
        });

        if (resumeResult.kind === 'completed' || resumeResult.kind === 'resumed_stream') {
          await clearPendingRequest(request.requestId);
          setAsyncPending(false);
          setPromptStatus(null);
          return;
        }

        if (resumeResult.kind === 'failed') {
          await markPendingRequestFailed(request.requestId, resumeResult.failure);
          presentPromptFailure(resumeResult.failure);
          return;
        }

        await patchPendingRequest(request.requestId, {
          status: 'reconnecting',
          jobId: resumeJobId,
        });
        await sleep(2500);
      }

      await patchPendingRequest(request.requestId, {
        status: 'accepted',
        jobId: resumeJobId,
      });
    },
    [
      clearPendingRequest,
      markPendingRequestFailed,
      patchPendingRequest,
      presentPromptFailure,
      resumePendingRequest,
    ]
  );

  const queueCurrentDraft = useCallback(async () => {
    if (!userHash) {
      return;
    }

    const nextQueuedPrompt: QueuedPromptDraft = {
      chatId,
      userId: userHash,
      createdAt: Date.now(),
      text: input,
      attachments: draftAttachments,
      webSearch: webSearchEnabled,
      modelId: selectedModel,
      reasoningEffort: selectedReasoningEffort,
      skipPiiRedaction: piiSettings.skipAll,
      piiEntities: piiSettings.skipAll ? undefined : piiSettings.entities,
      waitForRequestId:
        getPendingRequestForChat(chatId)?.requestId || latestPendingRequest?.requestId || null,
    };

    if (!encryptedChatV2Enabled) {
      await saveQueuedPromptForChat(nextQueuedPrompt);
    }
    setQueuedPrompt(nextQueuedPrompt);
    setInput('');
    setDraftAttachments([]);
    setWebSearchEnabled(false);
    setPromptStatus({
      type: 'success',
      message: queuedPrompt ? 'Queued follow-up updated.' : 'Queued follow-up saved.',
    });
  }, [
    chatId,
    draftAttachments,
    getPendingRequestForChat,
    input,
    latestPendingRequest,
    piiSettings.entities,
    piiSettings.skipAll,
    queuedPrompt,
    selectedModel,
    selectedReasoningEffort,
    encryptedChatV2Enabled,
    userHash,
    webSearchEnabled,
  ]);

  const restoreQueuedPrompt = useCallback(async () => {
    if (!queuedPrompt) {
      return;
    }

    setInput(queuedPrompt.text);
    setDraftAttachments(queuedPrompt.attachments);
    setWebSearchEnabled(queuedPrompt.webSearch);
    setSelectedModel(queuedPrompt.modelId);
    setSelectedReasoningEffort(queuedPrompt.reasoningEffort);
    setPiiSettings({
      ...piiSettings,
      skipAll: queuedPrompt.skipPiiRedaction,
      entities: queuedPrompt.skipPiiRedaction
        ? piiSettings.entities
        : queuedPrompt.piiEntities || piiSettings.entities,
    });
    if (!encryptedChatV2Enabled) {
      await clearQueuedPromptForChat(userHash || undefined, chatId);
    }
    setQueuedPrompt(null);

    const attachmentIssues = getQueuedPromptAttachmentIssues(queuedPrompt);
    if (attachmentIssues.length > 0) {
      setPromptStatus({
        type: 'error',
        message: `Re-attach ${attachmentIssues.join(', ')} before sending this queued follow-up.`,
      });
    }
  }, [chatId, encryptedChatV2Enabled, piiSettings, queuedPrompt, setPiiSettings, userHash]);

  const discardQueuedPrompt = useCallback(async () => {
    if (!encryptedChatV2Enabled) {
      await clearQueuedPromptForChat(userHash || undefined, chatId);
    }
    setQueuedPrompt(null);
  }, [chatId, encryptedChatV2Enabled, userHash]);

  useEffect(() => {
    if (
      isWalletReadyForChat &&
      promptStatus?.message === WALLET_RECONNECTING_MESSAGE
    ) {
      setPromptStatus(null);
    }
  }, [isWalletReadyForChat, promptStatus]);

  useEffect(() => {
    let cancelled = false;

    const hydrateQueuedPrompt = async () => {
      if (encryptedChatV2Enabled) {
        if (!cancelled) {
          setQueuedPrompt(null);
        }
        return;
      }
      const nextQueuedPrompt = await loadQueuedPromptForChat(userHash || undefined, chatId);
      if (!cancelled) {
        setQueuedPrompt(nextQueuedPrompt);
      }
    };

    void hydrateQueuedPrompt();

    return () => {
      cancelled = true;
    };
  }, [chatId, encryptedChatV2Enabled, userHash]);

  const requestInlinePreview = useCallback(
    async ({
      prompt,
      attachments,
      webSearch,
      modelId,
      reasoningEffort,
      nextSettings,
      knobs,
      preserveCurrent = false,
      persistSettings = false,
    }: {
      prompt: string;
      attachments: Attachment[];
      webSearch: boolean;
      modelId: ModelId;
      reasoningEffort: Gpt54ReasoningEffort;
      nextSettings: PiiSettings;
      knobs: PiiPreviewKnobs;
      preserveCurrent?: boolean;
      persistSettings?: boolean;
    }) => {
      if (prompt.trim().length === 0 && attachments.length === 0) {
        return;
      }

      if (!isWalletReadyForChat) {
        setPromptStatus({
          type: 'info',
          message: WALLET_RECONNECTING_MESSAGE,
        });
        return;
      }

      const requestId = generateUuid();
      let nextDraftReq: PromptRequestBase;

      try {
        nextDraftReq = buildPreviewDraftRequest(
          prompt,
          attachments,
          webSearch,
          modelId,
          reasoningEffort,
          nextSettings,
          knobs
        );
      } catch (error) {
        setInlinePreviewState((current) =>
          preserveCurrent && current
            ? {
                ...current,
                requestId,
                isPreviewing: false,
                errorMessage: formatPiiError(error),
              }
            : {
                preview: null,
                draftReq: null,
                requestId,
                isPreviewing: false,
                isApproving: false,
                isSending: false,
                errorMessage: formatPiiError(error),
              }
        );
        return;
      }

      setInlinePreviewState((current) =>
        preserveCurrent && current
          ? {
              ...current,
              requestId,
              isPreviewing: true,
              errorMessage: null,
            }
          : {
              preview: null,
              draftReq: nextDraftReq,
              requestId,
              isPreviewing: true,
              isApproving: false,
              isSending: false,
              errorMessage: null,
            }
      );

      try {
        const authPayload = await buildPiiAuthPayload('pii_preview');
        const preview = await piiPreview({ ...nextDraftReq, ...authPayload }, { requestId });
        setSelectedModel(nextDraftReq.modelId as ModelId);
        setSelectedReasoningEffort(
          getGpt54ReasoningEffort(nextDraftReq.modelId, nextDraftReq.reasoning)
        );
        if (persistSettings) {
          void setPiiSettings(nextSettings);
        }
        setInlinePreviewState((current) =>
          current && current.requestId === requestId
            ? {
                ...current,
                preview,
                draftReq: nextDraftReq,
                isPreviewing: false,
                errorMessage: null,
              }
            : current
        );
      } catch (error) {
        setInlinePreviewState((current) =>
          current && current.requestId === requestId
            ? {
                ...current,
                isPreviewing: false,
                errorMessage: formatPiiError(error),
              }
            : current
        );
      }
    },
    [
      buildPiiAuthPayload,
      buildPreviewDraftRequest,
      formatPiiError,
      isWalletReadyForChat,
      setPiiSettings,
    ]
  );

  const handleRequestPreview = useCallback(async () => {
    await requestInlinePreview({
      prompt: input,
      attachments: draftAttachments,
      webSearch: webSearchEnabled,
      modelId: selectedModel,
      reasoningEffort: selectedReasoningEffort,
      nextSettings: getEffectivePiiSettings(draftAttachments),
      knobs: DEFAULT_PII_PREVIEW_KNOBS,
    });
  }, [
    draftAttachments,
    getEffectivePiiSettings,
    input,
    requestInlinePreview,
    selectedModel,
    selectedReasoningEffort,
    webSearchEnabled,
  ]);

  const submitPromptDraft = useCallback(
    async (draft?: {
      prompt?: string;
      attachments?: Attachment[];
      webSearch?: boolean;
      modelId?: ModelId;
      reasoningEffort?: Gpt54ReasoningEffort;
      piiSettings?: PiiSettings;
      clearComposer?: boolean;
    }) => {
      const attachments = draft?.attachments ?? draftAttachments;
      const webSearch = draft?.webSearch ?? webSearchEnabled;
      const prompt = draft?.prompt ?? input;

      if (prompt.trim().length === 0 && attachments.length === 0) {
        return false;
      }

      if (isSubscriptionGatePending) {
        setPromptStatus({
          type: 'info',
          message: SUBSCRIPTION_CHECKING_MESSAGE,
        });
        return false;
      }

      if (isSubscriptionBlocked) {
        openSubscriptionPaywall();
        return false;
      }

      if (!isWalletReadyForChat) {
        setPromptStatus({
          type: 'info',
          message: WALLET_RECONNECTING_MESSAGE,
        });
        return false;
      }

      const submittedChatId = chatId;
      const effectivePiiSettings =
        draft?.piiSettings ?? getEffectivePiiSettings(attachments);
      const modelId = draft?.modelId ?? selectedModel;
      const reasoningEffort = draft?.reasoningEffort ?? selectedReasoningEffort;
      const shouldClearComposer = draft?.clearComposer !== false;

      setAsyncPending(false);

      const wasEditingMessageId = editingMessageId;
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

      if (editingMessageId) {
        setEditingMessageId(null);
        setEditingMessagePreview(null);
      }

      let submittedRequestId: string | null = null;

      try {
        const { promptPayload, userMessage } = buildPromptRequest(prompt, {
          modelId,
          reasoning: buildReasoningConfig(modelId, reasoningEffort),
          attachments,
          webSearch,
          piiSettings: effectivePiiSettings,
        });
        const requestId = generateUuid();
        submittedRequestId = requestId;
        const resultEncryption = encryptedChatV2Enabled
          ? createPromptResultEncryption()
          : null;
        const promptPayloadForSend: PromptRequest = {
          ...(promptPayload as PromptRequest),
          ...(resultEncryption ? { resultEncryption } : {}),
        };
        const preferAsync = getPromptPreferAsync();
        setPromptStatus(null);
        setSelectedModel(modelId);
        setSelectedReasoningEffort(reasoningEffort);
        await clearPendingRequestForChat(submittedChatId);
        const replay = buildPendingReplay(
          promptPayloadForSend,
          userMessage,
          resultEncryption?.key
        );
        await rememberPendingRequest({
          requestId,
          chatId: submittedChatId,
          userMessageId: userMessage.id,
          startedAt: userMessage.createdAt,
          requestMode: preferAsync ? 'async' : 'stream',
          resultEncryptionKey: resultEncryption?.key,
          ...replay,
          title: optimisticTitle,
        });
        if (shouldClearComposer) {
          setInput('');
          setDraftAttachments([]);
        }
        inFlightChatIdRef.current = submittedChatId;
        inFlightUserMessageIdRef.current = userMessage.id;
        inFlightStartedAtRef.current = userMessage.createdAt;

        const result = await sendPromptRequest({
          promptPayload: promptPayloadForSend,
          userMessage,
          requestId,
          preferAsync,
        });
        if (wasEditingMessageId) {
          setEditingMessageId(null);
          setEditingMessagePreview(null);
        }
        if (result?.mode === 'pending_recovery') {
          await markPendingRequestRecovering(requestId, {
            jobId: result.jobId,
          });
        } else if (result?.mode === 'async') {
          await handleAsyncAcceptedPrompt({
            requestId,
            chatId: submittedChatId,
            jobId: result.jobId,
            userMessageId: userMessage.id,
            startedAt: userMessage.createdAt,
            resultEncryptionKey: resultEncryption?.key,
          });
        } else {
          setAsyncPending(false);
          await clearPendingRequest(requestId);
        }
        return true;
      } catch (error) {
        const caughtError = error as { name?: string };
        const recoverableTransportError = isRecoverableNdjsonTransportError(error);
        const shouldRecoverPendingAbort =
          caughtError?.name === 'AbortError' &&
          Boolean(submittedRequestId) &&
          (appStateRef.current !== 'active' || backgroundAbortedRef.current);

        if ((recoverableTransportError || shouldRecoverPendingAbort) && submittedRequestId) {
          await markPendingRequestRecovering(submittedRequestId);
          return true;
        }

        if (caughtError?.name === 'AbortError') {
          setAsyncPending(false);
          if (submittedRequestId) {
            await clearPendingRequest(submittedRequestId);
          } else {
            await clearPendingRequestForChat(submittedChatId);
          }
        } else if (submittedRequestId) {
          await failPendingPrompt(submittedRequestId, { error });
        } else {
          presentPromptFailure(normalizePromptFailure({ error }));
        }
        return false;
      }
    },
    [
      buildPromptRequest,
      buildChatTitle,
      chatId,
      clearPendingRequest,
      clearPendingRequestForChat,
      draftAttachments,
      editingMessageId,
      encryptedChatV2Enabled,
      failPendingPrompt,
      buildPendingReplay,
      getEffectivePiiSettings,
      getPromptPreferAsync,
      handleAsyncAcceptedPrompt,
      input,
      isSubscriptionBlocked,
      isSubscriptionGatePending,
      isWalletReadyForChat,
      markPendingRequestRecovering,
      openSubscriptionPaywall,
      presentPromptFailure,
      registerPendingTitle,
      rememberPendingRequest,
      selectedModel,
      selectedReasoningEffort,
      sendPromptRequest,
      upsertLocalChat,
      webSearchEnabled,
    ]
  );

  const handleSubmit = useCallback(async () => {
    if (status === 'streaming' || status === 'submitted') {
      await queueCurrentDraft();
      return;
    }

    await submitPromptDraft();
  }, [queueCurrentDraft, status, submitPromptDraft]);

  useEffect(() => {
    if (!__DEV__ || !normalizedDebugPrompt) {
      return;
    }

    const dispatchKey = `${normalizedDebugPromptNonce || 'default'}:${normalizedDebugPrompt}`;
    if (debugPromptDispatchKeyRef.current === dispatchKey) {
      return;
    }

    if (
      !hasResolvedAuth ||
      !isAuthenticated ||
      !userHash ||
      !isWalletReadyForChat ||
      isSubscriptionGatePending ||
      isSubscriptionBlocked ||
      status === 'streaming' ||
      status === 'submitted'
    ) {
      return;
    }

    debugPromptDispatchKeyRef.current = dispatchKey;
    console.info('[PromptDebug] submitting debug prompt', {
      nonce: normalizedDebugPromptNonce,
      chatId,
      promptLength: normalizedDebugPrompt.length,
    });

    void submitPromptDraft({
      prompt: normalizedDebugPrompt,
      attachments: [],
      webSearch: false,
      clearComposer: true,
    })
      .then((sent) => {
        console.info('[PromptDebug] debug prompt completed', {
          nonce: normalizedDebugPromptNonce,
          chatId,
          sent,
        });
        if (sent) {
          clearShellRouteParams();
        }
      })
      .catch((error) => {
        console.warn('[PromptDebug] debug prompt failed', {
          nonce: normalizedDebugPromptNonce,
          chatId,
          message: error instanceof Error ? error.message : 'Unknown debug prompt error',
        });
      });
  }, [
    chatId,
    clearShellRouteParams,
    hasResolvedAuth,
    isAuthenticated,
    isSubscriptionBlocked,
    isSubscriptionGatePending,
    isWalletReadyForChat,
    normalizedDebugPrompt,
    normalizedDebugPromptNonce,
    status,
    submitPromptDraft,
    userHash,
  ]);

  useEffect(() => {
    if (!__DEV__) {
      return;
    }

    const documentDirectory = FileSystem.documentDirectory;
    if (!documentDirectory) {
      return;
    }

    const triggerUri = `${documentDirectory}${DEBUG_PROMPT_TRIGGER_FILENAME}`;
    const resultUri = `${documentDirectory}${DEBUG_PROMPT_RESULT_FILENAME}`;
    let cancelled = false;
    let isDispatching = false;

    const writeDebugPromptResult = async (payload: Record<string, unknown>) => {
      await FileSystem.writeAsStringAsync(
        resultUri,
        JSON.stringify(
          {
            ...payload,
            writtenAt: new Date().toISOString(),
          },
          null,
          2
        ),
        { encoding: FileSystem.EncodingType.UTF8 }
      ).catch(() => null);
    };

    const pollDebugPromptFile = async () => {
      if (
        cancelled ||
        isDispatching ||
        !hasResolvedAuth ||
        !isAuthenticated ||
        !userHash ||
        !isWalletReadyForChat ||
        isSubscriptionGatePending ||
        isSubscriptionBlocked ||
        status === 'streaming' ||
        status === 'submitted'
      ) {
        return;
      }

      const fileInfo = await FileSystem.getInfoAsync(triggerUri).catch(() => null);
      if (!fileInfo?.exists) {
        return;
      }

      let rawPayload = '';
      try {
        rawPayload = await FileSystem.readAsStringAsync(triggerUri, {
          encoding: FileSystem.EncodingType.UTF8,
        });
      } catch (error) {
        console.warn('[PromptDebug] failed to read debug prompt file', {
          message: error instanceof Error ? error.message : 'Unknown file read error',
        });
        return;
      }

      await FileSystem.deleteAsync(triggerUri, { idempotent: true }).catch(() => null);

      let parsed: { prompt?: unknown; nonce?: unknown } | null = null;
      try {
        parsed = JSON.parse(rawPayload);
      } catch (error) {
        console.warn('[PromptDebug] debug prompt file was not valid JSON', {
          message: error instanceof Error ? error.message : 'Invalid JSON',
        });
        return;
      }

      const prompt = typeof parsed?.prompt === 'string' ? parsed.prompt.trim() : '';
      if (!prompt) {
        console.warn('[PromptDebug] debug prompt file did not include a prompt');
        return;
      }

      const nonce = typeof parsed?.nonce === 'string' ? parsed.nonce.trim() : 'file';
      const dispatchKey = `file:${nonce}:${prompt}`;
      if (debugPromptDispatchKeyRef.current === dispatchKey) {
        return;
      }

      debugPromptDispatchKeyRef.current = dispatchKey;
      isDispatching = true;
      console.info('[PromptDebug] submitting file prompt', {
        nonce,
        chatId,
        promptLength: prompt.length,
      });
      await writeDebugPromptResult({
        status: 'submitting',
        nonce,
        chatId,
        promptLength: prompt.length,
      });

      try {
        const sent = await submitPromptDraft({
          prompt,
          attachments: [],
          webSearch: false,
          clearComposer: true,
        });
        console.info('[PromptDebug] file prompt completed', {
          nonce,
          chatId,
          sent,
        });
        await writeDebugPromptResult({
          status: sent ? 'sent' : 'not_sent',
          nonce,
          chatId,
          sent,
        });
      } catch (error) {
        console.warn('[PromptDebug] file prompt failed', {
          nonce,
          chatId,
          message: error instanceof Error ? error.message : 'Unknown debug prompt error',
        });
        await writeDebugPromptResult({
          status: 'failed',
          nonce,
          chatId,
          message: error instanceof Error ? error.message : 'Unknown debug prompt error',
        });
      } finally {
        isDispatching = false;
      }
    };

    const intervalId = setInterval(() => {
      void pollDebugPromptFile();
    }, 1000);
    void pollDebugPromptFile();

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [
    chatId,
    hasResolvedAuth,
    isAuthenticated,
    isSubscriptionBlocked,
    isSubscriptionGatePending,
    isWalletReadyForChat,
    status,
    submitPromptDraft,
    userHash,
  ]);

  const handleSteer = useCallback(async () => {
    if (input.trim().length === 0 && draftAttachments.length === 0) {
      return;
    }

    await discardQueuedPrompt();
    await stop();
    await submitPromptDraft();
  }, [discardQueuedPrompt, draftAttachments.length, input, stop, submitPromptDraft]);

  const handleInlineRepreview = useCallback(
    async ({
      nextDraftText,
      nextSettings,
      nextKnobs,
      nextModelId,
      nextReasoningEffort,
    }: {
      nextDraftText: string;
      nextSettings: PiiSettings;
      nextKnobs: PiiPreviewKnobs;
      nextModelId: ModelId;
      nextReasoningEffort: Gpt54ReasoningEffort;
    }) => {
      const hasVideoAttachments = draftAttachments.some((attachment) => attachment.type === 'video');
      const effectiveNextSettings = hasVideoAttachments
        ? {
            ...nextSettings,
            skipAll: true,
          }
        : nextSettings;

      await requestInlinePreview({
        prompt: nextDraftText,
        attachments: draftAttachments,
        webSearch: webSearchEnabled,
        modelId: nextModelId,
        reasoningEffort: nextReasoningEffort,
        nextSettings: effectiveNextSettings,
        knobs: nextKnobs,
        preserveCurrent: true,
        persistSettings: true,
      });
    },
    [draftAttachments, requestInlinePreview, webSearchEnabled]
  );

  const handlePreviewSend = useCallback(async (draftText: string) => {
    if (!inlinePreviewState?.preview || !inlinePreviewState.draftReq) {
      return;
    }

    if (isSubscriptionGatePending) {
      setPromptStatus({
        type: 'info',
        message: SUBSCRIPTION_CHECKING_MESSAGE,
      });
      return;
    }

    if (isSubscriptionBlocked) {
      openSubscriptionPaywall();
      return;
    }

    if (!isWalletReadyForChat) {
      setInlinePreviewState((current) =>
        current
          ? {
              ...current,
              errorMessage: WALLET_RECONNECTING_MESSAGE,
            }
          : current
      );
      return;
    }

    const previewState = inlinePreviewState;
    const preview = previewState.preview as PiiPreviewResponse;
    const draftReq = previewState.draftReq as PromptRequestBase;
    const submittedChatId = chatId;
    const requestId = previewState.requestId || generateUuid();
    const piiParameters = getPiiPreviewParameters(preview);
    const redactedPrompt = getPiiPreviewText(preview, draftReq);
    const resolvedContent = ensureAttachmentPrompt(
      draftText,
      draftReq,
      draftAttachments
    );
    const nextDraftReq: PromptRequestBase = {
      ...(draftReq as PromptRequestBase),
      message: {
        ...draftReq.message,
        content: resolvedContent,
      },
    };
    const optimisticTitle = buildChatTitle(draftText);
    const hasPiiParameters = Object.keys(piiParameters).length > 0;
    const wasEditingMessageId = editingMessageId;

    lastPromptTitleRef.current = optimisticTitle;
    setInlinePreviewState((current) =>
      current
        ? {
            ...current,
            requestId,
            draftReq: nextDraftReq,
            isApproving: true,
            isSending: false,
            errorMessage: null,
          }
        : current
    );

    try {
      const shouldBypassApproval = preview.stateless === true || preview.encryptedChatV2 === true;
      const approval = shouldBypassApproval
        ? null
        : await (async () => {
            const authPayload = await buildPiiAuthPayload('pii_approve');
            return piiApprove(
              {
                draftId: preview.draftId,
                clientDigest: preview.draftDigest,
                ...authPayload,
              },
              { requestId }
            );
          })();

      const promptReq: PromptRequest = {
        ...(nextDraftReq as PromptRequest),
        ...(approval
          ? {
              piiDraftId: approval.draftId,
              piiApprovalToken: approval.approvalToken,
            }
          : {}),
        ...(encryptedChatV2Enabled
          ? {
              encryptedChatV2: true,
              privacyMode: 'confidential_compute',
              chatPiiParameters: piiParameters,
            }
          : {}),
        csvs: undefined,
      };

      const userMessage: ChatHookMessage = {
        id: nextDraftReq.message.id,
        role: 'user',
        content: redactedPrompt,
        createdAt: nextDraftReq.message.createdAt,
        attachments: draftAttachments.length > 0 ? draftAttachments : undefined,
        metadata: hasPiiParameters
          ? {
              piiParameters,
              piiRedactionCounts: summarizePiiPlaceholders(Object.keys(piiParameters)),
            }
          : undefined,
      };

      setInlinePreviewState((current) =>
        current && current.requestId === requestId
          ? {
              ...current,
              isApproving: false,
              isSending: true,
            }
          : current
      );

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

      inFlightChatIdRef.current = submittedChatId;
      inFlightUserMessageIdRef.current = userMessage.id;
      inFlightStartedAtRef.current = userMessage.createdAt;

      const resultEncryption = encryptedChatV2Enabled
        ? createPromptResultEncryption()
        : null;
      const promptReqForSend: PromptRequest = {
        ...promptReq,
        ...(resultEncryption ? { resultEncryption } : {}),
      };
      const preferAsync = getPromptPreferAsync();
      setPromptStatus(null);
      await clearPendingRequestForChat(submittedChatId);
      const replay = buildPendingReplay(
        promptReqForSend,
        userMessage,
        resultEncryption?.key
      );
      await rememberPendingRequest({
        requestId,
        chatId: submittedChatId,
        userMessageId: userMessage.id,
        startedAt: userMessage.createdAt,
        requestMode: preferAsync ? 'async' : 'stream',
        resultEncryptionKey: resultEncryption?.key,
        ...replay,
        title: optimisticTitle,
      });
      const result = await sendPromptRequest({
        promptPayload: promptReqForSend,
        userMessage,
        requestId,
        preferAsync,
      });

      if (wasEditingMessageId) {
        setEditingMessageId(null);
        setEditingMessagePreview(null);
      }
      setInput('');
      setDraftAttachments([]);
      resetInlinePreviewState();

      if (result?.mode === 'pending_recovery') {
        await markPendingRequestRecovering(requestId, {
          jobId: result.jobId,
        });
      } else if (result?.mode === 'async') {
        await handleAsyncAcceptedPrompt({
          requestId,
          chatId: submittedChatId,
          jobId: result.jobId,
          userMessageId: userMessage.id,
          startedAt: userMessage.createdAt,
          resultEncryptionKey: resultEncryption?.key,
        });
      } else if (result?.mode === 'stream') {
        setAsyncPending(false);
        await clearPendingRequest(requestId);
      } else {
        setAsyncPending(false);
        await clearPendingRequest(requestId);
      }
    } catch (error) {
      const caughtError = error as { name?: string };
      const recoverableTransportError = isRecoverableNdjsonTransportError(error);
      const shouldRecoverPendingAbort =
        caughtError?.name === 'AbortError' &&
        (appStateRef.current !== 'active' || backgroundAbortedRef.current);

      if (recoverableTransportError) {
      } else if (shouldRecoverPendingAbort) {
      }

      if (recoverableTransportError || shouldRecoverPendingAbort) {
        if (wasEditingMessageId) {
          setEditingMessageId(null);
          setEditingMessagePreview(null);
        }
        setInput('');
        setDraftAttachments([]);
        resetInlinePreviewState();
        await markPendingRequestRecovering(requestId);
        return;
      }

      if (caughtError?.name === 'AbortError') {
        setAsyncPending(false);
        await clearPendingRequest(requestId);
        setInlinePreviewState((current) =>
          current && current.requestId === requestId
            ? {
                ...current,
                isApproving: false,
                isSending: false,
              }
            : current
        );
        return;
      }

      await failPendingPrompt(requestId, { error });
      setInlinePreviewState((current) =>
        current && current.requestId === requestId
          ? {
              ...current,
              isApproving: false,
              isSending: false,
              errorMessage: formatPiiError(error),
            }
          : current
      );
    }
  }, [
    buildChatTitle,
    buildPiiAuthPayload,
    chatId,
    clearPendingRequest,
    clearPendingRequestForChat,
    draftAttachments,
    editingMessageId,
    ensureAttachmentPrompt,
    encryptedChatV2Enabled,
    failPendingPrompt,
    buildPendingReplay,
    formatPiiError,
    getPromptPreferAsync,
    handleAsyncAcceptedPrompt,
    inlinePreviewState,
    isSubscriptionBlocked,
    isSubscriptionGatePending,
    isWalletReadyForChat,
    markPendingRequestRecovering,
    openSubscriptionPaywall,
    registerPendingTitle,
    rememberPendingRequest,
    resetInlinePreviewState,
    sendPromptRequest,
    upsertLocalChat,
  ]);

  const handleDraftTextChange = useCallback(
    (nextText: string) => {
      invalidateInlinePreview();
      setInput(nextText);
    },
    [invalidateInlinePreview]
  );

  const handleAddDraftAttachments = useCallback(
    (nextAttachments: Attachment[]) => {
      if (nextAttachments.length === 0) {
        return;
      }
      invalidateInlinePreview();
      setDraftAttachments((current) => [...current, ...nextAttachments]);
    },
    [invalidateInlinePreview]
  );

  const handleRemoveDraftAttachment = useCallback(
    (index: number) => {
      invalidateInlinePreview();
      setDraftAttachments((current) => current.filter((_, currentIndex) => currentIndex !== index));
    },
    [invalidateInlinePreview]
  );

  const handleToggleSkipAll = useCallback(() => {
    invalidateInlinePreview();
    toggleSkipAll();
  }, [invalidateInlinePreview, toggleSkipAll]);

  const handleToggleEntity = useCallback(
    (entity: PiiEntity) => {
      invalidateInlinePreview();
      toggleEntity(entity);
    },
    [invalidateInlinePreview, toggleEntity]
  );

  const handleThemeToggle = () => {
    // Toggle between light and dark, keeping system as an option in settings
    setThemeMode(colorScheme === 'dark' ? 'light' : 'dark');
  };

  const handleToggleWebSearch = () => {
    if (!selectedModelSupportsWebSearch) {
      return;
    }
    invalidateInlinePreview();
    setWebSearchEnabled((prev) => !prev);
  };

  const handleSelectModel = (modelId: ModelId) => {
    const modelSupportsSearch = supportsWebSearch(modelId);
    if (webSearchEnabled && !modelSupportsSearch) {
      return;
    }
    invalidateInlinePreview();
    setSelectedModel(modelId);
  };

  const handleSelectReasoningEffort = (effort: Gpt54ReasoningEffort) => {
    invalidateInlinePreview();
    setSelectedReasoningEffort(effort);
  };

  const handleStartEditMessage = useCallback(
    (message: ChatHookMessage) => {
      if (message.role !== 'user') {
        return;
      }

      if (status === 'streaming' || status === 'submitted') {
        stop();
      }

      resetInlinePreviewState();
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
    [resetInlinePreviewState, setMessages, status, stop, setPromptStatus, setShowScrollToBottom]
  );

  const handleCancelEdit = useCallback(() => {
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
      chatData: {
        messages?: any[];
        piiParameters?: Record<string, string>;
        title?: string;
        parentChatId?: string | null;
        parent_chat_id?: string | null;
        branchedFromMessageId?: string | null;
        branched_from_message_id?: string | null;
      } | null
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
      setChatLineage({
        parentChatId:
          typeof (chatData.parentChatId ?? chatData.parent_chat_id) === 'string'
            ? String(chatData.parentChatId ?? chatData.parent_chat_id)
            : null,
        branchedFromMessageId:
          typeof (chatData.branchedFromMessageId ?? chatData.branched_from_message_id) === 'string'
            ? String(chatData.branchedFromMessageId ?? chatData.branched_from_message_id)
            : null,
      });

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

  const selectChatById = useCallback(async (selectedChatId: string, options?: { respectStreamingGuard?: boolean }) => {
    if (!userHash) return false;
    setPromptStatus(null);

    if (chatReadAuthDecision.status === 'pending') {
      return false;
    }
    if (chatReadAuthDecision.status === 'blocked') {
      setPromptStatus({
        type: 'error',
        message: chatReadAuthDecision.message,
      });
      return false;
    }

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
  }, [applyFetchedChatData, chatReadAuthDecision, fetchChat, userHash]);

  const handleSelectChat = useCallback((selectedChatId: string) => {
    resetInlinePreviewState();
    void selectChatById(selectedChatId, { respectStreamingGuard: true });
  }, [resetInlinePreviewState, selectChatById]);

  const handleBranchMessage = useCallback(
    async (message: ChatHookMessage) => {
      if (!userHash || !account?.address || !account.signMessage) {
        setPromptStatus({
          type: 'error',
          message: 'Wallet connection required to branch this chat.',
        });
        return;
      }
      if (message.role !== 'user') {
        return;
      }

      try {
        const newChatId = generateUuid();
        const branchSourceIndex = messages.findIndex(
          (candidate) => candidate.id === message.id && candidate.role === 'user'
        );
        const branchMessages =
          branchSourceIndex >= 0 ? messages.slice(0, branchSourceIndex + 1) : [message];

        if (encryptedChatV2Enabled) {
          await saveEncryptedChatSnapshot({
            userId: userHash,
            chatId: newChatId,
            messages: branchMessages,
            title: buildChatTitle(message.content),
            parentChatId: chatId,
            branchedFromMessageId: message.id,
          });
        } else {
          const url = buildTeeEnclaveUrl('/chat/branch');
          if (!url) {
            throw new Error('TEE enclave URL not configured.');
          }
          const authMessage = buildAuthMessage('chat_write');
          const signature = await account.signMessage({ message: authMessage });
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              ...buildApiHeaders(account.address, newChatId),
              ...(buildWalletAuthHeaders(
                account.address,
                authMessage,
                signature
              ) as Record<string, string>),
            },
            body: JSON.stringify({
              userId: userHash,
              sourceChatId: chatId,
              branchFromMessageId: message.id,
              newChatId,
              walletAddress: account.address,
              authMessage,
              message: authMessage,
              signature,
            }),
          });

          if (!response.ok) {
            throw new Error(`Failed to branch chat (${response.status})`);
          }
        }

        setPromptStatus({
          type: 'success',
          message: 'Opened branched chat.',
        });
        router.push({ pathname: '/chat', params: { chatId: newChatId } });
      } catch (error) {
        setPromptStatus({
          type: 'error',
          message: error instanceof Error ? error.message : 'Failed to branch chat.',
        });
      }
    },
    [account, buildChatTitle, chatId, encryptedChatV2Enabled, messages, router, saveEncryptedChatSnapshot, userHash]
  );

  const handleNewChat = () => {
    resetInlinePreviewState();
    setPromptStatus(null);
    setChatLineage(null);
    autoScrollPausedRef.current = false;
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    startNewChat();
  };

  const handleStopStreaming = async () => {
    await stop();
    setAsyncPending(false);
    void clearPendingRequestForChat(chatId);
  };

  const hasAssistantAfterAnchor = useCallback(
    (
      messageList: any[] | undefined | null,
      anchorMessageId?: string | null,
      anchorStartedAt?: number | null
    ): boolean => {
      const list = Array.isArray(messageList) ? messageList : [];
      if (list.length === 0) {
        return false;
      }

      if (anchorMessageId) {
        const anchorIdx = list.findIndex((message) => message?.id === anchorMessageId);
        if (anchorIdx >= 0) {
          return list.slice(anchorIdx + 1).some(
            (message) =>
              (message?.role === 'assistant' || message?.role === 'Assistant') &&
              typeof message?.content === 'string' &&
              message.content.trim().length > 0
          );
        }
      }

      if (typeof anchorStartedAt === 'number' && anchorStartedAt > 0) {
        return list.some((message) => {
          if (!(message?.role === 'assistant' || message?.role === 'Assistant')) {
            return false;
          }
          const createdAt =
            typeof message?.createdAt === 'number' ? message.createdAt : 0;
          return (
            createdAt >= anchorStartedAt &&
            typeof message?.content === 'string' &&
            message.content.trim().length > 0
          );
        });
      }

      return list.some(
        (message) =>
          (message?.role === 'assistant' || message?.role === 'Assistant') &&
          typeof message?.content === 'string' &&
          message.content.trim().length > 0
      );
    },
    []
  );

  const clearResolvedPendingRequest = useCallback(
    async (
      pendingRequest: PendingPromptRequest | null | undefined,
      messageList?: any[] | undefined | null
    ) => {
      if (!pendingRequest) {
        return false;
      }

      const anchorMessageId =
        pendingRequest.userMessageId || inFlightUserMessageIdRef.current;
      const anchorStartedAt =
        pendingRequest.startedAt || inFlightStartedAtRef.current;
      if (!hasAssistantAfterAnchor(messageList ?? messages, anchorMessageId, anchorStartedAt)) {
        return false;
      }

      await clearPendingRequest(pendingRequest.requestId);
      setAsyncPending(false);
      setPromptStatus(null);
      return true;
    },
    [clearPendingRequest, hasAssistantAfterAnchor, messages]
  );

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

    if (chatReadAuthDecision.status === 'pending') {
      return;
    }
    if (chatReadAuthDecision.status === 'blocked') {
      setAsyncPending(false);
      if (!options?.silent) {
        setPromptStatus({
          type: 'error',
          message: chatReadAuthDecision.message,
        });
      }
      return;
    }

    if (
      trackedRequest.status === 'failed' &&
      !isInterruptedPromptFailure(
        trackedRequest.errorInfo,
        trackedRequest.lastError || 'Generation failed. Please retry.'
      )
    ) {
      setAsyncPending(false);
      setPromptStatus({
        type: 'error',
        message: getPromptFailureMessage(
          trackedRequest.errorInfo,
          trackedRequest.lastError || 'Generation failed. Please retry.'
        ),
      });
      return;
    }

    const anchorChatId = trackedRequest.chatId || inFlightChatIdRef.current;
    const anchorMessageId = trackedRequest.userMessageId || inFlightUserMessageIdRef.current;
    const anchorStartedAt = trackedRequest.startedAt || inFlightStartedAtRef.current;
    const requestId = trackedRequest.requestId || generateUuid();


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

    try {
      if (await clearResolvedPendingRequest(trackedRequest)) {
        return;
      }

      if (!silent) {
        setPromptStatus({
          type: 'info',
          message: 'Generating…',
        });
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

        const currentReadDecision = chatReadAuthDecisionRef.current;
        if (currentReadDecision.status === 'pending') {
          attempt += 1;
          await sleep(nextDelay);
          continue;
        }
        if (currentReadDecision.status === 'blocked') {
          throw new Error(currentReadDecision.message);
        }

        const chatData = await fetchChat(userHash, chatId);
        if (!chatData?.messages || chatData.messages.length === 0) {
          attempt += 1;
          await sleep(nextDelay);
          continue;
        }

        const hasAssistant = hasAssistantAfterAnchor(
          chatData.messages,
          anchorMessageId,
          anchorStartedAt
        );

        if (!hasAssistant) {
          attempt += 1;
          await sleep(nextDelay);
          continue;
        }

        applyFetchedChatData(chatId, chatData);
        await refreshHistory();
        await clearPendingRequest(trackedRequest.requestId);
        setAsyncPending(false);
        setPromptStatus(null);
        return;
      }

      // Timed out: clear the sticky loading state but keep the chat usable.
      await failPendingPrompt(trackedRequest.requestId, {
        error: new Error('Timed out while waiting for the server response.'),
      });
    } catch (error) {
      await failPendingPrompt(trackedRequest.requestId, {
        error,
        fallbackUserMessage: 'Connection interrupted. Please retry.',
      });
    } finally {
      resumeReconcileInProgressRef.current = false;
    }
  }, [
    applyFetchedChatData,
    chatReadAuthDecision,
    chatId,
    clearPendingRequest,
    clearResolvedPendingRequest,
    failPendingPrompt,
    fetchChat,
    getPendingRequestForChat,
    hasAssistantAfterAnchor,
    isInterruptedPromptFailure,
    latestPendingRequest,
    patchPendingRequest,
    refreshHistory,
    userHash,
  ]);

  const recoveryOwnerRef = useRef(userHash);
  recoveryOwnerRef.current = userHash;

  const recoverPendingRequest = useCallback(
    async (
      pendingRequest: PendingPromptRequest | null | undefined,
      trigger: 'resume' | 'async_accept' = 'resume',
      options?: { silent?: boolean }
    ) => {
      if (!pendingRequest || pendingRequest.userId !== recoveryOwnerRef.current || pendingRecoveryInProgressRef.current) {
        if (pendingRequest && pendingRecoveryInProgressRef.current) {
          console.info('[Prompt] recovery skipped; already running', {
            requestId: pendingRequest.requestId,
            chatId: pendingRequest.chatId,
            jobId: pendingRequest.jobId,
          });
        }
        return;
      }
      if (pendingRequest.chatId !== chatId) {
        console.info('[Prompt] recovery skipped; chat mismatch', {
          requestId: pendingRequest.requestId,
          pendingChatId: pendingRequest.chatId,
          activeChatId: chatId,
        });
        return;
      }
      if (chatReadAuthDecision.status === 'pending') {
        console.info('[Prompt] recovery deferred; auth pending', {
          requestId: pendingRequest.requestId,
          chatId: pendingRequest.chatId,
          jobId: pendingRequest.jobId,
        });
        return;
      }
      if (chatReadAuthDecision.status === 'blocked') {
        setAsyncPending(false);
        if (!options?.silent) {
          setPromptStatus({
            type: 'error',
            message: chatReadAuthDecision.message,
          });
        }
        return;
      }

      pendingRecoveryInProgressRef.current = true;
      console.info('[Prompt] recovery started', {
        requestId: pendingRequest.requestId,
        chatId: pendingRequest.chatId,
        jobId: pendingRequest.jobId,
        status: pendingRequest.status,
        trigger,
      });
      try {
        if (
          pendingRequest.status === 'failed' &&
          !isInterruptedPromptFailure(
            pendingRequest.errorInfo,
            pendingRequest.lastError || 'Generation failed. Please retry.'
          )
        ) {
          setAsyncPending(false);
          setPromptStatus({
            type: 'error',
            message: getPromptFailureMessage(
              pendingRequest.errorInfo,
              pendingRequest.lastError || 'Generation failed. Please retry.'
            ),
          });
          return;
        }

        if (pendingRequest.status === 'failed') {
          await markPendingRequestRecovering(pendingRequest.requestId, {
            jobId: pendingRequest.jobId,
            showMessage: false,
          });
        }

        if (await clearResolvedPendingRequest(pendingRequest)) {
          return;
        }

        const replay = readPendingReplay(pendingRequest);
        if (replay && (replay.promptPayload.userId !== pendingRequest.userId ||
            replay.promptPayload.chatId !== pendingRequest.chatId ||
            replay.userMessage.id !== pendingRequest.userMessageId)) {
          throw new Error('Saved replay does not match this account and request.');
        }
        const submittedUserMessage =
          replay?.userMessage ||
          messages.find((message) => message.id === pendingRequest.userMessageId);

        if (pendingRequest.userId !== recoveryOwnerRef.current) return;
        const resumeResult = await resumePendingRequest({
          requestId: pendingRequest.requestId,
          chatId: pendingRequest.chatId,
          jobId: pendingRequest.jobId,
          assistantMessageId: pendingRequest.assistantMessageId,
          userMessageId: pendingRequest.userMessageId,
          submittedUserMessage,
          startedAt: pendingRequest.startedAt,
          resultEncryptionKey: pendingRequest.resultEncryptionKey,
        });

        if (resumeResult.kind === 'completed') {
          console.info('[Prompt] recovery completed from snapshot', {
            requestId: pendingRequest.requestId,
            chatId: pendingRequest.chatId,
            jobId: resumeResult.jobId || pendingRequest.jobId,
          });
          await clearPendingRequest(pendingRequest.requestId);
          setAsyncPending(false);
          setPromptStatus(null);
          return;
        }

        if (resumeResult.kind === 'resumed_stream') {
          console.info('[Prompt] recovery completed from stream', {
            requestId: pendingRequest.requestId,
            chatId: pendingRequest.chatId,
            jobId: resumeResult.jobId || pendingRequest.jobId,
          });
          setAsyncPending(false);
          setPromptStatus(null);
          return;
        }

        if (resumeResult.kind === 'failed') {
          console.warn('[Prompt] recovery failed from job', {
            requestId: pendingRequest.requestId,
            chatId: pendingRequest.chatId,
            jobId: resumeResult.jobId || pendingRequest.jobId,
          });
          await markPendingRequestFailed(
            pendingRequest.requestId,
            resumeResult.failure
          );
          presentPromptFailure(resumeResult.failure);
          return;
        }

        if (resumeResult.kind === 'needs_reconcile' && resumeResult.confirmedMissing && replay && (pendingRequest.retryCount || 0) < 2) {
          console.info('[Prompt] recovery replaying request', {
            requestId: pendingRequest.requestId,
            chatId: pendingRequest.chatId,
            jobId: pendingRequest.jobId,
            retryCount: pendingRequest.retryCount || 0,
          });
          const saved = await patchPendingRequest(pendingRequest.requestId, {
            status: 'reconnecting',
            retryCount: (pendingRequest.retryCount || 0) + 1,
          });
          if (!saved || pendingRequest.userId !== recoveryOwnerRef.current) return;
          let replayResult: Awaited<ReturnType<typeof sendPromptRequest>>;
          try {
            replayResult = await sendPromptRequest({
              promptPayload: replay.promptPayload,
              userMessage: replay.userMessage,
              requestId: pendingRequest.requestId,
              preferAsync: true,
            });
          } catch (error) {
            await failPendingPrompt(pendingRequest.requestId, {
              error,
              jobId: pendingRequest.jobId,
              fallbackUserMessage: 'Connection interrupted. Please retry.',
            });
            return;
          }

          if (replayResult?.mode === 'async' || replayResult?.mode === 'pending_recovery') {
            console.info('[Prompt] recovery replay accepted', {
              requestId: pendingRequest.requestId,
              chatId: pendingRequest.chatId,
              jobId: replayResult.jobId || pendingRequest.jobId,
              mode: replayResult.mode,
            });
            await handleAsyncAcceptedPrompt({
              requestId: pendingRequest.requestId,
              chatId: pendingRequest.chatId,
              jobId: replayResult.jobId,
              assistantMessageId: pendingRequest.assistantMessageId,
              userMessageId: pendingRequest.userMessageId,
              startedAt: pendingRequest.startedAt,
              resultEncryptionKey: pendingRequest.resultEncryptionKey,
            });
            return;
          }

          if (replayResult?.mode === 'stream') {
            console.info('[Prompt] recovery replay completed as stream', {
              requestId: pendingRequest.requestId,
              chatId: pendingRequest.chatId,
              jobId: replayResult.jobId || pendingRequest.jobId,
            });
            await clearPendingRequest(pendingRequest.requestId);
            setAsyncPending(false);
            setPromptStatus(null);
            return;
          }
        }

        console.info('[Prompt] recovery falling back to chat reconcile', {
          requestId: pendingRequest.requestId,
          chatId: pendingRequest.chatId,
          jobId: pendingRequest.jobId,
        });
        await reconcileChatAfterResume(trigger, options);
      } catch (error) {
        if (pendingRequest.userId === recoveryOwnerRef.current) {
          await failPendingPrompt(pendingRequest.requestId, { error });
        }
      } finally {
        console.info('[Prompt] recovery finished', {
          requestId: pendingRequest.requestId,
          chatId: pendingRequest.chatId,
          jobId: pendingRequest.jobId,
        });
        pendingRecoveryInProgressRef.current = false;
      }
    },
    [
      chatId,
      chatReadAuthDecision,
      clearPendingRequest,
      clearResolvedPendingRequest,
      failPendingPrompt,
      isInterruptedPromptFailure,
      markPendingRequestFailed,
      markPendingRequestRecovering,
      messages,
      presentPromptFailure,
      handleAsyncAcceptedPrompt,
      patchPendingRequest,
      readPendingReplay,
      reconcileChatAfterResume,
      resumePendingRequest,
      sendPromptRequest,
    ]
  );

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

    if (
      pendingRequest.chatId === chatId &&
      (status === 'submitted' || status === 'streaming')
    ) {
      return;
    }

    // Do not auto-select or auto-recover another chat on cold launch.
    // Recovery begins only once the affected chat is actually open.
    if (pendingRequest.chatId !== chatId) {
      return;
    }

    if (chatReadAuthDecision.status === 'pending') {
      return;
    }
    if (chatReadAuthDecision.status === 'blocked') {
      setAsyncPending(false);
      setPromptStatus({
        type: 'error',
        message: chatReadAuthDecision.message,
      });
      return;
    }

    if (autoRecoveredRequestIdRef.current === pendingRequest.requestId) {
      return;
    }

    autoRecoveredRequestIdRef.current = pendingRequest.requestId;
    void recoverPendingRequest(
      pendingRequest,
      pendingRequest.requestMode === 'async' ? 'async_accept' : 'resume',
      { silent: true }
    );
  }, [
    chatReadAuthDecision,
    chatId,
    getPendingRequestForChat,
    latestPendingRequest,
    normalizedRouteChatId,
    pendingRequestsReady,
    recoverPendingRequest,
    status,
    userHash,
  ]);

  useEffect(() => {
    if (!queuedPrompt || !pendingRequestsReady || !userHash) {
      if (!queuedPrompt) {
        queuedAutoDispatchKeyRef.current = null;
      }
      return;
    }
    if (queuedPrompt.userId !== userHash || queuedPrompt.chatId !== chatId) {
      return;
    }
    if (status !== 'ready') {
      return;
    }

    const pendingForChat = getPendingRequestForChat(chatId, { includeFailed: true });
    if (pendingForChat) {
      return;
    }

    const dispatchKey = `${queuedPrompt.chatId}:${queuedPrompt.waitForRequestId || 'none'}`;
    if (queuedAutoDispatchKeyRef.current === dispatchKey) {
      return;
    }
    queuedAutoDispatchKeyRef.current = dispatchKey;

    const attachmentIssues = getQueuedPromptAttachmentIssues(queuedPrompt);
    if (attachmentIssues.length > 0) {
      setPromptStatus({
        type: 'error',
        message: `Queued follow-up is waiting on ${attachmentIssues.join(', ')}. Open it to re-attach those files.`,
      });
      return;
    }

    void (async () => {
      const submitted = await submitPromptDraft({
        prompt: queuedPrompt.text,
        attachments: queuedPrompt.attachments,
        webSearch: queuedPrompt.webSearch,
        modelId: queuedPrompt.modelId,
        reasoningEffort: queuedPrompt.reasoningEffort,
        piiSettings: {
          ...DEFAULT_PII_SETTINGS,
          skipAll: queuedPrompt.skipPiiRedaction,
          entities: queuedPrompt.skipPiiRedaction
            ? DEFAULT_PII_SETTINGS.entities
            : queuedPrompt.piiEntities || DEFAULT_PII_SETTINGS.entities,
        },
        clearComposer: false,
      });
      if (!submitted) {
        queuedAutoDispatchKeyRef.current = null;
        return;
      }
      if (!encryptedChatV2Enabled) {
        await clearQueuedPromptForChat(userHash, chatId);
      }
      setQueuedPrompt(null);
    })();
  }, [
    chatId,
    encryptedChatV2Enabled,
    getPendingRequestForChat,
    pendingRequestsReady,
    queuedPrompt,
    status,
    submitPromptDraft,
    userHash,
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

  useEffect(() => {
    const currentStreaming = status === 'streaming' || status === 'submitted';
    isStreamingRef.current = currentStreaming;
    uiStreamingRef.current =
      currentStreaming || (streamingChatId !== null && streamingChatId === chatId);
  }, [chatId, status, streamingChatId]);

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
      const pendingRequest =
        getPendingRequestForChat(chatId, { includeFailed: true }) ||
        (latestPendingRequest?.chatId === chatId ? latestPendingRequest : undefined);


      if (nextAppState === 'background' || nextAppState === 'inactive') {
        backgroundAbortedRef.current = Boolean(pendingRequest) || isStreamingRef.current;
        if (resumeGraceTimerRef.current) {
          clearTimeout(resumeGraceTimerRef.current);
          resumeGraceTimerRef.current = null;
        }
      }

      const returningToActive =
        nextAppState === 'active' && (previousState === 'background' || previousState === 'inactive');

      if (returningToActive) {
        if (resumeGraceTimerRef.current) {
          clearTimeout(resumeGraceTimerRef.current);
          resumeGraceTimerRef.current = null;
        }

        if (!backgroundAbortedRef.current && !pendingRequest) {
          return;
        }

        backgroundAbortedRef.current = false;
        if (!pendingRequest) {
          return;
        }

        resumeGraceTimerRef.current = setTimeout(() => {
          resumeGraceTimerRef.current = null;
          const activePendingRequest =
            getPendingRequestForChat(chatId, { includeFailed: true }) ||
            (latestPendingRequest?.chatId === chatId ? latestPendingRequest : undefined);
          if (!activePendingRequest) {
            return;
          }

          const msSinceLastActivity = Date.now() - lastStreamActivityAtRef.current;
          const hadRecentStreamActivity =
            lastStreamActivityAtRef.current > 0 && msSinceLastActivity < 1200;
          if (uiStreamingRef.current && hadRecentStreamActivity) {
            return;
          }

          void recoverPendingRequest(
            activePendingRequest,
            activePendingRequest.requestMode === 'async' ? 'async_accept' : 'resume',
            { silent: true }
          );
        }, 1200);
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
  }, [chatId, getPendingRequestForChat, latestPendingRequest, recoverPendingRequest, status]);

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

  useEffect(() => {
    if (!normalizedRoutePanel) {
      return;
    }
    setDrawerPanel(normalizedRoutePanel);
    setIsDrawerOpen(true);
    clearShellRouteParams();
  }, [clearShellRouteParams, normalizedRoutePanel]);

  useEffect(() => {
    if (normalizedRouteOverlay !== 'auth') {
      return;
    }
    clearShellRouteParams();
  }, [clearShellRouteParams, normalizedRouteOverlay]);

  // Edge swipe gesture to open drawer
  const edgeSwipeGesture = Gesture.Pan()
    .onUpdate((event) => {
      // Only trigger if swipe starts from left edge (first 50px)
      if (event.absoluteX < 50 && event.translationX > 20) {
        setDrawerPanel('history');
        setIsDrawerOpen(true);
      }
    });

  const shouldCollapseComposer =
    messages.length > 0 &&
    !input.trim() &&
    !editingMessageId &&
    status !== 'streaming' &&
    status !== 'submitted' &&
    draftAttachments.length === 0 &&
    !inlinePreviewState &&
    !queuedPrompt;

  const queuedPromptSummary = useMemo(() => {
    if (!queuedPrompt) {
      return null;
    }
    const trimmed = queuedPrompt.text.trim();
    if (trimmed) {
      return trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
    }
    if (queuedPrompt.attachments.length > 0) {
      return `${queuedPrompt.attachments.length} attachment${
        queuedPrompt.attachments.length === 1 ? '' : 's'
      } queued`;
    }
    return 'Queued follow-up';
  }, [queuedPrompt]);

  return (
    <GestureDetector gesture={edgeSwipeGesture}>
      <SafeAreaView style={[styles.container, { backgroundColor: canvas }]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardView}
          keyboardVerticalOffset={0}
        >
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                setDrawerPanel('history');
                setIsDrawerOpen(true);
              }}
              style={styles.menuButton}
              activeOpacity={0.6}
            >
              <MenuIcon size={22} color={text} />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                hapticLight();
                setDrawerPanel('subscription');
                setIsDrawerOpen(true);
              }}
              style={[styles.upgradePill, { backgroundColor: brandBlueStrong }]}
              activeOpacity={0.85}
            >
              <LockIcon size={12} color="#FFFFFF" />
              <Text style={styles.upgradePillText}>Upgrade</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                hapticLight();
                handleThemeToggle();
              }}
              style={styles.themeButton}
            >
              {colorScheme === 'dark' ? (
                <SunIcon size={20} color={text} />
              ) : (
                <MoonIcon size={20} color={text} />
              )}
            </TouchableOpacity>
          </View>

        {chatLineage?.parentChatId ? (
          <View style={[styles.branchBanner, { backgroundColor: card, borderColor: border }]}>
            <Text style={[styles.branchBannerText, { color: subtleText }]}>
              Branched from an earlier prompt in another chat.
            </Text>
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                router.push({ pathname: '/chat', params: { chatId: chatLineage.parentChatId! } });
              }}
              style={[styles.branchBannerButton, { backgroundColor: brandBlue }]}
            >
              <Text style={styles.branchBannerButtonText}>Open Source</Text>
            </TouchableOpacity>
          </View>
        ) : null}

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
            {messages.length === 0 && !dataStream ? (
              <View style={styles.emptyState}>
                <Greeting />
              </View>
            ) : null}
            
            {messages.map((message) => (
              <View key={message.id}>
                <Message message={message} />
                <MessageActions
                  message={message}
                  onEdit={handleStartEditMessage}
                  onBranch={handleBranchMessage}
                />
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
                  openSubscriptionPaywall();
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
              <ChevronDownIcon size={18} color="#FFFFFF" />
            </TouchableOpacity>
          )}
        </View>

          {/* Input */}
          <View style={styles.inputWrapper}>
            <View
              pointerEvents="none"
              style={[
                styles.bottomFade,
                { backgroundColor: bottomOverlay },
              ]}
            />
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
            {queuedPrompt ? (
              <View style={[styles.queuedBanner, { backgroundColor: card, borderColor: border }]}>
                <View style={styles.queuedBannerTextWrap}>
                  <Text style={[styles.queuedBannerLabel, { color: brandBlue }]}>
                    Queued Follow-Up
                  </Text>
                  <Text numberOfLines={1} style={[styles.queuedBannerPreview, { color: subtleText }]}>
                    {queuedPromptSummary}
                  </Text>
                </View>
                <View style={styles.queuedBannerActions}>
                  <TouchableOpacity
                    onPress={() => {
                      hapticLight();
                      void restoreQueuedPrompt();
                    }}
                    style={[styles.queuedBannerButton, { borderColor: border }]}
                  >
                    <Text style={[styles.queuedBannerButtonText, { color: text }]}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      hapticLight();
                      void discardQueuedPrompt();
                    }}
                    style={[styles.queuedBannerButton, { borderColor: border }]}
                  >
                    <Text style={[styles.queuedBannerButtonText, { color: destructive }]}>Clear</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
            <MultimodalInput
              value={input}
              attachments={draftAttachments}
              previewState={
                inlinePreviewState
                  ? {
                      preview: inlinePreviewState.preview,
                      draftReq: inlinePreviewState.draftReq,
                      isPreviewing: inlinePreviewState.isPreviewing,
                      isSending:
                        inlinePreviewState.isApproving || inlinePreviewState.isSending,
                      errorMessage: inlinePreviewState.errorMessage,
                    }
                  : null
              }
              onChangeText={handleDraftTextChange}
              onAddAttachments={handleAddDraftAttachments}
              onRemoveAttachment={handleRemoveDraftAttachment}
              onSubmit={handleSubmit}
              onStop={handleStopStreaming}
              onSteer={handleSteer}
              hasQueuedPrompt={Boolean(queuedPrompt)}
              onRequestPreview={() => {
                void handleRequestPreview();
              }}
              onHidePreview={handleHideInlinePreview}
              onPreviewRepreview={(args) => {
                void handleInlineRepreview(args);
              }}
              onPreviewSend={(draftText) => {
                void handlePreviewSend(draftText);
              }}
              status={status}
              disabled={
                !isAuthenticated || isAnotherChatStreaming
              }
              sendDisabled={!isWalletReadyForChat || isSubscriptionGatePending}
              onPressPiiSettings={() => setShowPiiModal(true)}
              piiEnabled={piiEnabled}
              piiCount={piiSettings.entities.length}
              piiDisabled={piiSettingsLoading}
              piiLoading={piiSettingsLoading}
              selectedModel={selectedModel}
              disabledModels={webSearchEnabled ? modelsWithoutWebSearch : undefined}
              webSearchEnabled={webSearchEnabled}
              onToggleWebSearch={handleToggleWebSearch}
              webSearchDisabled={!selectedModelSupportsWebSearch}
              collapsed={shouldCollapseComposer}
              headerAccessory={
                <View style={styles.headerAccessoryControls}>
                  <ModelSelector
                    selectedModel={selectedModel}
                    onSelectModel={handleSelectModel}
                    disabled={false}
                    disabledModels={webSearchEnabled ? modelsWithoutWebSearch : undefined}
                  />
                  <Gpt54ThinkingSelector
                    selectedModel={selectedModel}
                    selectedEffort={selectedReasoningEffort}
                    onSelectEffort={handleSelectReasoningEffort}
                    disabled={false}
                  />
                </View>
              }
            />
          </View>
        </KeyboardAvoidingView>

        {/* Chat Drawer */}
        <ChatDrawer
          isOpen={isDrawerOpen}
          panel={drawerPanel}
          onClose={() => setIsDrawerOpen(false)}
          onPanelChange={setDrawerPanel}
          onSelectChat={handleSelectChat}
          onNewChat={handleNewChat}
          onRequireAuth={() => setDrawerPanel('history')}
          isAuthenticated={isAuthenticated}
          userId={userHash || undefined}
          currentChatId={chatId}
          streamingChatId={streamingChatId}
        />

        {!isAuthenticated ? <AuthSheet /> : null}

        <PiiSettingsModal
          visible={showPiiModal}
          onClose={() => setShowPiiModal(false)}
          settings={piiSettings}
          toggleSkipAll={handleToggleSkipAll}
          toggleEntity={handleToggleEntity}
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
    paddingTop: 10,
    paddingBottom: 8,
  },
  menuButton: {
    width: 40,
    height: 40,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  headerAccessoryControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  upgradePill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 29,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: '#5CBEFE',
  },
  upgradePillText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  themeButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  messagesContainer: {
    flex: 1,
  },
  messagesWrapper: {
    flex: 1,
  },
  messagesContent: {
    flexGrow: 1,
    paddingTop: 24,
    paddingBottom: 32,
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
    minHeight: 460,
  },
  scrollToBottomButton: {
    position: 'absolute',
    right: 16,
    bottom: 12,
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 16,
    elevation: 6,
  },
  inputWrapper: {
    position: 'relative',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'ios' ? 12 : 16,
  },
  bottomFade: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 0,
    height: 132,
    borderRadius: 28,
    opacity: 0.88,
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
  branchBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 10,
    borderWidth: 1,
    borderRadius: 10,
  },
  branchBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  branchBannerButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  branchBannerButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  queuedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
    padding: 12,
    borderWidth: 1,
    borderRadius: 12,
  },
  queuedBannerTextWrap: {
    flex: 1,
    gap: 2,
  },
  queuedBannerLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  queuedBannerPreview: {
    fontSize: 12,
  },
  queuedBannerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  queuedBannerButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 8,
  },
  queuedBannerButtonText: {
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
