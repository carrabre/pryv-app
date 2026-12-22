import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';
import ChatScreen from '../app/chat';
import { forInference } from '@/lib/pii/history';
import type { NdjsonTransportError } from '@/utils/ndjson';

const mockUseAccount = jest.fn();
const mockUseTheme = jest.fn();
const mockUseChatContext = jest.fn();
const mockUseSubscriptionContext = jest.fn();
const mockUseChatHistoryContext = jest.fn();
const mockUsePiiSettings = jest.fn();
const mockUseThemeColor = jest.fn();
const mockUseRouter = jest.fn();
const mockUseLocalSearchParams = jest.fn();
const mockMultimodalInput = jest.fn<null, [unknown]>(() => null);
const mockMessageActions = jest.fn<null, [any]>(() => null);
const mockChatDrawer = jest.fn<null, [any]>(() => null);
const mockPiiPreview = jest.fn();
const mockPiiApprove = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
  multiRemove: jest.fn(),
  multiSet: jest.fn(),
  getAllKeys: jest.fn().mockResolvedValue([]),
}));

type MockMultimodalInputProps = {
  onChangeText: (text: string) => void;
  onSubmit: () => Promise<void>;
  onRequestPreview?: () => void;
  onPreviewSend: () => Promise<void>;
  previewState?: {
    preview: unknown;
    draftReq: unknown;
    isPreviewing: boolean;
    isSending: boolean;
    errorMessage?: string | null;
  } | null;
};

jest.mock('expo-router', () => ({
  useRouter: () => mockUseRouter(),
  useLocalSearchParams: () => mockUseLocalSearchParams(),
}));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: jest.fn(),
}));

jest.mock('@/providers/AccountProvider', () => ({
  useAccount: () => mockUseAccount(),
}));

jest.mock('@/providers/ThemeProvider', () => ({
  useTheme: () => mockUseTheme(),
}));

jest.mock('@/providers/ChatProvider', () => ({
  useChatContext: () => mockUseChatContext(),
}));

jest.mock('@/providers/SubscriptionProvider', () => ({
  useSubscriptionContext: () => mockUseSubscriptionContext(),
}));

jest.mock('@/providers/ChatHistoryProvider', () => ({
  useChatHistoryContext: () => mockUseChatHistoryContext(),
}));

jest.mock('@/hooks/usePiiSettings', () => ({
  usePiiSettings: () => mockUsePiiSettings(),
}));

jest.mock('@/hooks/useThemeColor', () => ({
  useThemeColor: (...args: unknown[]) => mockUseThemeColor(...args),
}));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn(
    (path: string) => `https://api.example.com/${path.replace(/^\/+/, '')}`
  ),
  MAX_PDF_PAGES: 5,
  MAX_VISION_IMAGES: 5,
}));

jest.mock('@/components/chat/MultimodalInput', () => ({
  MultimodalInput: (props: unknown) => mockMultimodalInput(props),
}));
jest.mock('@/components/AuthSheet', () => ({
  AuthSheet: () => null,
}));

jest.mock('@/components/chat/Message', () => ({ Message: () => null }));
jest.mock('@/components/chat/ThinkingMessage', () => ({ ThinkingMessage: () => null }));
jest.mock('@/components/chat/MessageActions', () => ({ MessageActions: (props: unknown) => mockMessageActions(props) }));
jest.mock('@/components/chat/Greeting', () => ({ Greeting: () => null }));
jest.mock('@/components/chat/ModelSelector', () => ({ ModelSelector: () => null }));
jest.mock('@/components/chat/PiiSettingsModal', () => ({ PiiSettingsModal: () => null }));
jest.mock('@/components/pii/PiiApprovalModal', () => ({ PiiApprovalModal: () => null }));
jest.mock('@/components/PryvLogo', () => ({ PryvLogo: () => null }));
jest.mock('@/components/ChatDrawer', () => ({ ChatDrawer: (props: unknown) => mockChatDrawer(props) }));
jest.mock('@/components/icons', () => ({
  ChevronDownIcon: () => null,
  LockIcon: () => null,
  SettingsIcon: () => null,
  SunIcon: () => null,
  MoonIcon: () => null,
  MenuIcon: () => null,
  PlusIcon: () => null,
}));
jest.mock('@/lib/pii/client', () => ({
  piiPreview: (...args: unknown[]) => mockPiiPreview(...args),
  piiApprove: (...args: unknown[]) => mockPiiApprove(...args),
}));

jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  Gesture: {
    Pan: () => {
      const chain = {
        onUpdate: () => chain,
        onEnd: () => chain,
      };
      return chain;
    },
  },
}));

jest.mock('@/utils/haptics', () => ({
  hapticLight: jest.fn(),
}));

describe('ChatScreen wallet readiness', () => {
  let appStateListener: ((state: string) => void) | null = null;
  let originalFetch: typeof global.fetch | undefined;
  const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    jest.clearAllMocks();
    mockPiiPreview.mockResolvedValue({
      draftId: 'draft-1', draftDigest: 'a'.repeat(64), expiresAt: Date.now() + 60000,
      preview: { provider: 'openai', modelId: 'gpt-5.5', cleanPrompt: 'hello' },
      piiParameters: {},
    });
    mockPiiApprove.mockResolvedValue({ draftId: 'draft-1', approvalToken: 'approved' });
    appStateListener = null;
    originalFetch = global.fetch;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(
      ((type: string, listener: (state: string) => void) => {
        if (type === 'change') {
          appStateListener = listener;
        }
        return { remove: jest.fn() };
      }) as typeof AppState.addEventListener
    );

    mockUseRouter.mockReturnValue({
      prefetch: jest.fn(),
      push: jest.fn(),
    });
    mockUseLocalSearchParams.mockReturnValue({});
    mockUseTheme.mockReturnValue({
      colorScheme: 'light',
      setThemeMode: jest.fn(),
    });
    mockUseThemeColor.mockReturnValue('#111111');
    mockUsePiiSettings.mockReturnValue({
      settings: {
        skipAll: false,
        entities: ['email'],
      },
      isLoading: false,
      toggleSkipAll: jest.fn(),
      toggleEntity: jest.fn(),
      setSettings: jest.fn(),
    });
    mockUseChatHistoryContext.mockReturnValue({
      fetchChat: jest.fn(),
      refreshHistory: jest.fn(),
      upsertLocalChat: jest.fn(),
      updateLocalChatTitle: jest.fn(),
      cacheChatPiiParameters: jest.fn(),
      cacheMessagePiiSegments: jest.fn(),
      getCachedChatPiiParameters: jest.fn(),
      getCachedMessagePiiSegments: jest.fn(),
    });
    mockUseSubscriptionContext.mockReturnValue({
      subscription: {
        hasSubscription: true,
        provider: 'stripe',
        tier: 'pro',
        status: 'active',
      },
      checking: false,
      isLoading: false,
    });
    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest: jest.fn(),
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      inFlightRequestId: null,
      pendingRequestsReady: true,
      latestPendingRequest: null,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn(),
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn(),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'needs_reconcile',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });
  });

  afterEach(() => {
    if (originalFetch) {
      global.fetch = originalFetch;
    } else {
      delete (global as { fetch?: typeof global.fetch }).fetch;
    }
  });

  it('keeps the composer interactive while send stays disabled until wallet signing is ready', () => {
    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: true,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: false,
    });

    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<ChatScreen />);
    });

    expect(mockMultimodalInput).toHaveBeenCalled();
    expect(mockMultimodalInput.mock.lastCall?.[0]).toMatchObject({
      disabled: false,
      sendDisabled: true,
    });
    expect(JSON.stringify(tree!.toJSON())).toContain('Wallet reconnecting');

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });

    act(() => {
      tree!.update(<ChatScreen />);
    });

    expect(mockMultimodalInput.mock.lastCall?.[0]).toMatchObject({
      disabled: false,
      sendDisabled: false,
    });
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Wallet reconnecting');
  });

  it('keeps recoverable transport interruptions pending instead of failing immediately', async () => {
    const transportError: NdjsonTransportError = {
      name: 'NdjsonTransportError',
      message: 'Network request failed',
      kind: 'network',
      status: 0,
      statusText: '',
      responseTextLength: 0,
      hadData: false,
      recoverable: true,
    };
    const trackPendingRequest = jest.fn().mockImplementation(async () => {
      appStateListener?.('background');
    });
    const patchPendingRequest = jest.fn().mockResolvedValue(undefined);
    const markPendingRequestFailed = jest.fn().mockResolvedValue(undefined);
    const buildPromptRequest = jest.fn().mockReturnValue({
      promptPayload: {
        userId: 'a'.repeat(64),
        chatId: 'chat-1',
        modelId: 'gpt-5.5',
        provider: 'openai',
        message: {
          id: 'msg-1',
          role: 'user',
          content: 'hello',
          createdAt: 123,
        },
      },
      userMessage: {
        id: 'msg-1',
        role: 'user',
        content: 'hello',
        createdAt: 123,
      },
      sanitizedPiiSettings: {
        skipAll: false,
        entities: ['email'],
      },
    });

    const sendPromptRequest = jest.fn().mockRejectedValue(transportError);

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest,
      sendPromptRequest,
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      inFlightRequestId: 'req-1',
      pendingRequestsReady: true,
      latestPendingRequest: null,
      trackPendingRequest,
      patchPendingRequest,
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn(),
      markPendingRequestFailed,
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'resumed_stream',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ChatScreen />);
    });

    const inputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;
    await act(async () => {
      inputProps.onChangeText('hello');
    });

    const updatedInputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;
    const submit = updatedInputProps.onSubmit;

    await act(async () => {
      await submit();
    });

    await act(async () => {
      await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onPreviewSend();
    });
    expect(trackPendingRequest).toHaveBeenCalled();
    expect(patchPendingRequest).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: 'reconnecting',
      })
    );
    expect(markPendingRequestFailed).not.toHaveBeenCalled();
    expect(JSON.stringify(tree!.toJSON())).toContain('Generating');
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Connection interrupted. Please retry.');
  });

  it('keeps a background abort pending instead of surfacing the retry banner immediately', async () => {
    const abortError = Object.assign(new Error('Request aborted'), {
      name: 'AbortError',
    });
    const trackPendingRequest = jest.fn().mockResolvedValue(undefined);
    const patchPendingRequest = jest.fn().mockResolvedValue(undefined);
    const markPendingRequestFailed = jest.fn().mockResolvedValue(undefined);
    const buildPromptRequest = jest.fn().mockReturnValue({
      promptPayload: {
        userId: 'a'.repeat(64),
        chatId: 'chat-1',
        modelId: 'gpt-5.5',
        provider: 'openai',
        message: {
          id: 'msg-1',
          role: 'user',
          content: 'hello',
          createdAt: 123,
        },
      },
      userMessage: {
        id: 'msg-1',
        role: 'user',
        content: 'hello',
        createdAt: 123,
      },
      sanitizedPiiSettings: {
        skipAll: false,
        entities: ['email'],
      },
    });
    const sendPromptRequest = jest.fn().mockRejectedValue(abortError);

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest,
      sendPromptRequest,
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      inFlightRequestId: 'req-1',
      pendingRequestsReady: true,
      latestPendingRequest: null,
      trackPendingRequest,
      patchPendingRequest,
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn(),
      markPendingRequestFailed,
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'needs_reconcile',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ChatScreen />);
    });

    const inputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;
    await act(async () => {
      inputProps.onChangeText('hello');
    });

    const updatedInputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;

    await act(async () => {
      appStateListener?.('background');
      await updatedInputProps.onSubmit();
    });

    await act(async () => {
      await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onPreviewSend();
    });
    expect(trackPendingRequest).toHaveBeenCalled();
    expect(patchPendingRequest).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: 'reconnecting',
      })
    );
    expect(markPendingRequestFailed).not.toHaveBeenCalled();
    expect(JSON.stringify(tree!.toJSON())).toContain('Generating');
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Connection interrupted. Please retry.');
  });

  it('does not surface the interrupted retry text for a previously failed pending request', async () => {
    const pendingRequest = {
      requestId: 'req-pending',
      userId: 'a'.repeat(64),
      chatId: 'chat-1',
      userMessageId: 'msg-user-1',
      startedAt: 123,
      updatedAt: 456,
      status: 'failed' as const,
      requestMode: 'stream' as const,
      retryCount: 1,
      lastError: 'Connection interrupted. Please retry.',
      errorInfo: {
        userMessage: 'Connection interrupted. Please retry.',
      },
    };
    const resumePendingRequest = jest.fn().mockResolvedValue({
      kind: 'resumed_stream',
      requestId: 'req-pending',
      chatId: 'chat-1',
      jobId: 'job-1',
    });

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatContext.mockReturnValue({
      messages: [{ id: 'msg-user-1', role: 'user', content: 'hello', createdAt: 123 }],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest: jest.fn(),
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      pendingRequestsReady: true,
      latestPendingRequest: pendingRequest,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn().mockResolvedValue(undefined),
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn().mockReturnValue(pendingRequest),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest,
    });

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ChatScreen />);
      await Promise.resolve();
    });

    expect(resumePendingRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'req-pending',
        chatId: 'chat-1',
      })
    );
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Connection interrupted. Please retry.');
  });

  it('does not auto-select or auto-recover a different chat on cold launch', () => {
    const fetchChat = jest.fn();
    const pendingRequest = {
      requestId: 'req-pending',
      userId: 'a'.repeat(64),
      chatId: 'chat-2',
      startedAt: 123,
      updatedAt: 456,
      status: 'accepted' as const,
      retryCount: 0,
    };

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatHistoryContext.mockReturnValue({
      fetchChat,
      refreshHistory: jest.fn(),
      upsertLocalChat: jest.fn(),
      updateLocalChatTitle: jest.fn(),
      cacheChatPiiParameters: jest.fn(),
      cacheMessagePiiSegments: jest.fn(),
      getCachedChatPiiParameters: jest.fn(),
      getCachedMessagePiiSegments: jest.fn(),
    });
    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest: jest.fn(),
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      inFlightRequestId: null,
      pendingRequestsReady: true,
      latestPendingRequest: pendingRequest,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn(),
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn().mockReturnValue(undefined),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'resumed_stream',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });

    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<ChatScreen />);
    });

    expect(fetchChat).not.toHaveBeenCalled();
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Generating');
  });

  it('starts recovery once the pending chat becomes active', async () => {
    const pendingRequest = {
      requestId: 'req-pending',
      userId: 'a'.repeat(64),
      chatId: 'chat-2',
      startedAt: 123,
      updatedAt: 456,
      status: 'accepted' as const,
      retryCount: 0,
    };
    const fetchChat = jest.fn();
    global.fetch = jest.fn(
      () =>
        new Promise(() => {
          return undefined;
        })
    ) as typeof global.fetch;

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn().mockResolvedValue('sig'),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatHistoryContext.mockReturnValue({
      fetchChat,
      refreshHistory: jest.fn(),
      upsertLocalChat: jest.fn(),
      updateLocalChatTitle: jest.fn(),
      cacheChatPiiParameters: jest.fn(),
      cacheMessagePiiSegments: jest.fn(),
      getCachedChatPiiParameters: jest.fn(),
      getCachedMessagePiiSegments: jest.fn(),
    });
    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest: jest.fn(),
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      inFlightRequestId: null,
      pendingRequestsReady: true,
      latestPendingRequest: pendingRequest,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn().mockResolvedValue(undefined),
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn().mockReturnValue(undefined),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'needs_reconcile',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ChatScreen />);
    });

    expect(JSON.stringify(tree!.toJSON())).not.toContain('Generating');

    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-2',
      buildPromptRequest: jest.fn(),
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      inFlightRequestId: null,
      pendingRequestsReady: true,
      latestPendingRequest: pendingRequest,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn().mockResolvedValue(undefined),
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn().mockImplementation((chatId: string) =>
        chatId === 'chat-2' ? pendingRequest : undefined
      ),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'resumed_stream',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });

    await act(async () => {
      tree!.update(<ChatScreen />);
      await Promise.resolve();
    });

    expect(JSON.stringify(tree!.toJSON())).not.toContain('Generating');
  });

  it('does not fail a lingering pending stream when the assistant message already exists', async () => {
    const clearPendingRequest = jest.fn().mockResolvedValue(undefined);
    const markPendingRequestFailed = jest.fn().mockResolvedValue(undefined);
    const resumePendingRequest = jest.fn();
    const pendingRequest = {
      requestId: 'req-pending',
      userId: 'a'.repeat(64),
      chatId: 'chat-1',
      userMessageId: 'msg-user-1',
      startedAt: 123,
      updatedAt: 456,
      status: 'submitted' as const,
      requestMode: 'stream' as const,
      retryCount: 0,
    };

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatContext.mockReturnValue({
      messages: [
        {
          id: 'msg-user-1',
          role: 'user',
          content: 'hello',
          createdAt: 123,
        },
        {
          id: 'assistant-1',
          role: 'assistant',
          content: 'done',
          createdAt: 456,
        },
      ],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest: jest.fn(),
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      pendingRequestsReady: true,
      latestPendingRequest: pendingRequest,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn(),
      clearPendingRequest,
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn().mockReturnValue(pendingRequest),
      markPendingRequestFailed,
      resumePendingRequest,
    });

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ChatScreen />);
      await Promise.resolve();
    });

    expect(clearPendingRequest).toHaveBeenCalledWith('req-pending');
    expect(markPendingRequestFailed).not.toHaveBeenCalled();
    expect(resumePendingRequest).not.toHaveBeenCalled();
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Generation failed');
  });

  it('in verified-only builds, never takes a pending prompt\'s answer from a stored chat copy', async () => {
    const saved = {
      verified: process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE,
      signers: process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS,
    };
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = 'true';
    process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS = '{"configured":true}';
    try {
      const clearPendingRequest = jest.fn().mockResolvedValue(undefined);
      const markPendingRequestFailed = jest.fn().mockResolvedValue(undefined);
      const patchPendingRequest = jest.fn().mockResolvedValue(undefined);
      // The status gives no readable result, so the outcome is unknown.
      const resumePendingRequest = jest.fn().mockResolvedValue({ kind: 'needs_reconcile', requestId: 'req-pending', chatId: 'chat-1' });
      // Storage holds a chat copy with an answer under the announced assistant id.
      const storedChat = {
        messages: [
          { id: 'msg-user-1', role: 'user', content: 'hello', createdAt: 123 },
          { id: 'assistant-1', role: 'assistant', content: 'Stored copy', createdAt: 456 },
        ],
      };
      const fetchChat = jest.fn().mockResolvedValue(storedChat);
      const pendingRequest = {
        requestId: 'req-pending',
        userId: 'a'.repeat(64),
        chatId: 'chat-1',
        userMessageId: 'msg-user-1',
        assistantMessageId: 'assistant-1',
        resultEncryptionKey: 'one-time-key',
        startedAt: 123,
        updatedAt: 456,
        status: 'submitted' as const,
        requestMode: 'async' as const,
        retryCount: 0,
      };
      mockUseAccount.mockReturnValue({
        account: { address: '0xabc', signMessage: jest.fn().mockResolvedValue('sig') },
        isAuthenticated: true,
        isWalletAutoConnecting: false,
        userHash: 'a'.repeat(64),
        canSignAuthenticatedRequests: true,
      });
      mockUseChatHistoryContext.mockReturnValue({
        fetchChat,
        refreshHistory: jest.fn(),
        encryptedChatV2Enabled: true,
        upsertLocalChat: jest.fn(),
        updateLocalChatTitle: jest.fn(),
        cacheChatPiiParameters: jest.fn(),
        cacheMessagePiiSegments: jest.fn(),
        getCachedChatPiiParameters: jest.fn(),
        getCachedMessagePiiSegments: jest.fn(),
      });
      mockUseChatContext.mockReturnValue({
        messages: storedChat.messages,
        status: 'ready',
        dataStream: null,
        chatId: 'chat-1',
        buildPromptRequest: jest.fn(),
        sendPromptRequest: jest.fn(),
        stop: jest.fn(),
        loadChat: jest.fn(),
        startNewChat: jest.fn(),
        limitInfo: null,
        entitlementState: null,
        setMessages: jest.fn(),
        streamingChatId: null,
        registerPendingTitle: jest.fn(),
        pendingRequestsReady: true,
        latestPendingRequest: pendingRequest,
        trackPendingRequest: jest.fn(),
        patchPendingRequest,
        clearPendingRequest,
        clearPendingRequestForChat: jest.fn(),
        getPendingRequestForChat: jest.fn().mockReturnValue(pendingRequest),
        markPendingRequestFailed,
        resumePendingRequest,
      });

      await act(async () => {
        renderer.create(<ChatScreen />);
        await flushMicrotasks();
      });

      // Recovery reads the status with the request's one-time key...
      expect(resumePendingRequest).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'req-pending', resultEncryptionKey: 'one-time-key' }));
      // ...and, without a readable result, neither resolves the prompt from the chat on screen nor
      // polls storage for a copy: it stays pending, and the next recovery reads the status again.
      expect(fetchChat).not.toHaveBeenCalled();
      expect(clearPendingRequest).not.toHaveBeenCalled();
      expect(markPendingRequestFailed).not.toHaveBeenCalled();
      expect(patchPendingRequest).toHaveBeenLastCalledWith('req-pending', expect.objectContaining({ status: 'reconnecting' }));
    } finally {
      for (const [name, value] of [['EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE', saved.verified], ['EXPO_PUBLIC_PRYV_SEALED_SIGNERS', saved.signers]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('waits for the resume grace window before attempting background recovery', async () => {
    jest.useFakeTimers();
    const resumePendingRequest = jest.fn().mockResolvedValue({
      kind: 'resumed_stream',
      requestId: 'req-pending',
      chatId: 'chat-1',
      jobId: 'job-1',
    });
    const markPendingRequestFailed = jest.fn().mockResolvedValue(undefined);
    const pendingRequest = {
      requestId: 'req-pending',
      userId: 'a'.repeat(64),
      chatId: 'chat-1',
      userMessageId: 'msg-user-1',
      startedAt: 123,
      updatedAt: 456,
      status: 'submitted' as const,
      requestMode: 'stream' as const,
      retryCount: 0,
    };

    try {
      mockUseAccount.mockReturnValue({
        account: {
          address: '0xabc',
          signMessage: jest.fn(),
        },
        isAuthenticated: true,
        isWalletAutoConnecting: false,
        userHash: 'a'.repeat(64),
        canSignAuthenticatedRequests: true,
      });
      mockUseChatContext.mockReturnValue({
        messages: [{ id: 'msg-user-1', role: 'user', content: 'hello', createdAt: 123 }],
        status: 'streaming',
        dataStream: null,
        chatId: 'chat-1',
        buildPromptRequest: jest.fn(),
        sendPromptRequest: jest.fn(),
        stop: jest.fn(),
        loadChat: jest.fn(),
        startNewChat: jest.fn(),
        limitInfo: null,
        entitlementState: null,
        setMessages: jest.fn(),
        streamingChatId: 'chat-1',
        registerPendingTitle: jest.fn(),
        pendingRequestsReady: true,
        latestPendingRequest: pendingRequest,
        trackPendingRequest: jest.fn(),
        patchPendingRequest: jest.fn(),
        clearPendingRequest: jest.fn(),
        clearPendingRequestForChat: jest.fn(),
        getPendingRequestForChat: jest.fn().mockReturnValue(pendingRequest),
        markPendingRequestFailed,
        resumePendingRequest,
      });

      await act(async () => {
        renderer.create(<ChatScreen />);
      });

      await act(async () => {
        appStateListener?.('background');
        jest.advanceTimersByTime(2000);
        appStateListener?.('active');
      });

      expect(resumePendingRequest).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(1200);
        await Promise.resolve();
      });

      expect(resumePendingRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: 'req-pending',
          chatId: 'chat-1',
        })
      );
      expect(markPendingRequestFailed).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('clears the pending request when background recovery completes after resume', async () => {
    jest.useFakeTimers();
    const clearPendingRequest = jest.fn().mockResolvedValue(undefined);
    const resumePendingRequest = jest.fn().mockResolvedValue({
      kind: 'completed',
      requestId: 'req-pending',
      chatId: 'chat-1',
      jobId: 'job-1',
    });
    const pendingRequest = {
      requestId: 'req-pending',
      userId: 'a'.repeat(64),
      chatId: 'chat-1',
      userMessageId: 'msg-user-1',
      startedAt: 123,
      updatedAt: 456,
      status: 'submitted' as const,
      requestMode: 'stream' as const,
      retryCount: 0,
    };

    try {
      mockUseAccount.mockReturnValue({
        account: {
          address: '0xabc',
          signMessage: jest.fn(),
        },
        isAuthenticated: true,
        isWalletAutoConnecting: false,
        userHash: 'a'.repeat(64),
        canSignAuthenticatedRequests: true,
      });
      mockUseChatContext.mockReturnValue({
        messages: [{ id: 'msg-user-1', role: 'user', content: 'hello', createdAt: 123 }],
        status: 'streaming',
        dataStream: null,
        chatId: 'chat-1',
        buildPromptRequest: jest.fn(),
        sendPromptRequest: jest.fn(),
        stop: jest.fn(),
        loadChat: jest.fn(),
        startNewChat: jest.fn(),
        limitInfo: null,
        entitlementState: null,
        setMessages: jest.fn(),
        streamingChatId: 'chat-1',
        registerPendingTitle: jest.fn(),
        pendingRequestsReady: true,
        latestPendingRequest: pendingRequest,
        trackPendingRequest: jest.fn(),
        patchPendingRequest: jest.fn().mockResolvedValue(undefined),
        clearPendingRequest,
        clearPendingRequestForChat: jest.fn(),
        getPendingRequestForChat: jest.fn().mockReturnValue(pendingRequest),
        markPendingRequestFailed: jest.fn(),
        resumePendingRequest,
      });

      await act(async () => {
        renderer.create(<ChatScreen />);
      });

      await act(async () => {
        appStateListener?.('background');
        jest.advanceTimersByTime(2000);
        appStateListener?.('active');
      });

      expect(resumePendingRequest).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(1200);
        await Promise.resolve();
      });

      expect(resumePendingRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: 'req-pending',
          chatId: 'chat-1',
        })
      );
      expect(clearPendingRequest).toHaveBeenCalledWith('req-pending');
    } finally {
      jest.useRealTimers();
    }
  });

  it('falls back to chat reconcile when resume requests need reconcile', async () => {
    const clearPendingRequest = jest.fn().mockResolvedValue(undefined);
    const fetchChat = jest.fn().mockResolvedValue({
      messages: [
        {
          id: 'msg-user-1',
          role: 'user',
          content: 'hello',
          createdAt: 123,
        },
        {
          id: 'assistant-1',
          role: 'assistant',
          content: 'done',
          createdAt: 456,
        },
      ],
      piiParameters: {},
      title: 'Recovered chat',
    });
    const resumePendingRequest = jest.fn().mockResolvedValue({
      kind: 'needs_reconcile',
      requestId: 'req-pending',
      chatId: 'chat-1',
      jobId: 'job-1',
    });
    const patchPendingRequest = jest.fn().mockResolvedValue(undefined);
    const pendingRequest = {
      requestId: 'req-pending',
      userId: 'a'.repeat(64),
      chatId: 'chat-1',
      userMessageId: 'msg-user-1',
      startedAt: 123,
      updatedAt: 456,
      status: 'submitted' as const,
      requestMode: 'stream' as const,
      retryCount: 0,
      jobId: 'job-1',
    };

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatHistoryContext.mockReturnValue({
      fetchChat,
      refreshHistory: jest.fn().mockResolvedValue(undefined),
      upsertLocalChat: jest.fn(),
      updateLocalChatTitle: jest.fn(),
      cacheChatPiiParameters: jest.fn(),
      cacheMessagePiiSegments: jest.fn(),
      getCachedChatPiiParameters: jest.fn(),
      getCachedMessagePiiSegments: jest.fn(),
    });
    mockUseChatContext.mockReturnValue({
      messages: [{ id: 'msg-user-1', role: 'user', content: 'hello', createdAt: 123 }],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest: jest.fn(),
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      pendingRequestsReady: true,
      latestPendingRequest: pendingRequest,
      trackPendingRequest: jest.fn(),
      patchPendingRequest,
      clearPendingRequest,
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn().mockReturnValue(pendingRequest),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest,
    });

    await act(async () => {
      renderer.create(<ChatScreen />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(resumePendingRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'req-pending',
        chatId: 'chat-1',
      })
    );
    expect(fetchChat).toHaveBeenCalledWith('a'.repeat(64), 'chat-1');
    expect(patchPendingRequest).toHaveBeenCalledWith(
      'req-pending',
      expect.objectContaining({ status: 'reconnecting' })
    );
    expect(clearPendingRequest).toHaveBeenCalledWith('req-pending');
  });

  it.each([false, true])('previews on send and waits for approval (encrypted=%s)', async (encrypted) => {
    if (encrypted) {
      mockUseChatHistoryContext.mockReturnValue({
        ...mockUseChatHistoryContext(),
        encryptedChatV2Enabled: true,
      });
      mockPiiPreview.mockResolvedValue({
        draftDigest: 'b'.repeat(64), stateless: true, encryptedChatV2: true,
        previewDigestSupported: true, previewReceipt: 'v1.preview.123.' + 'a'.repeat(64),
        preview: { provider: 'openai', modelId: 'gpt-5.5', cleanPrompt: 'hello' },
        piiParameters: { '<PERSON_1>': 'personal value' },
      });
    }
    const sendPromptRequest = jest.fn().mockResolvedValue({
      mode: 'stream',
      requestId: 'req-1',
      chatId: 'chat-1',
    });
    const buildPromptRequest = jest.fn().mockReturnValue({
      promptPayload: {
        userId: 'a'.repeat(64),
        chatId: 'chat-1',
        modelId: 'gpt-5.5',
        provider: 'openai',
        encryptedChatV2: encrypted,
        noSave: encrypted,
        privacyMode: encrypted ? 'confidential_compute' : 'legacy_plaintext',
        message: {
          id: 'msg-1',
          role: 'user',
          content: 'hello',
          createdAt: 123,
        },
      },
      userMessage: {
        id: 'msg-1',
        role: 'user',
        content: 'hello',
        createdAt: 123,
      },
      sanitizedPiiSettings: {
        skipAll: false,
        entities: ['email'],
      },
    });

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn().mockResolvedValue('signature'),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest,
      sendPromptRequest,
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      pendingRequestsReady: true,
      latestPendingRequest: null,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn(),
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn(),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'needs_reconcile',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });

    await act(async () => {
      renderer.create(<ChatScreen />);
    });

    const inputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;
    await act(async () => {
      inputProps.onChangeText('hello');
    });

    const updatedInputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;
    await act(async () => {
      await updatedInputProps.onSubmit();
    });

    expect(mockPiiPreview).toHaveBeenCalledTimes(1);
    expect(sendPromptRequest).not.toHaveBeenCalled();
    await act(async () => {
      await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onPreviewSend();
    });
    expect(sendPromptRequest).toHaveBeenCalledWith(expect.objectContaining({
      promptPayload: expect.objectContaining(encrypted
        ? { previewReceipt: 'v1.preview.123.' + 'a'.repeat(64), previewDigest: 'b'.repeat(64), encryptedChatV2: true, noSave: true }
        : { piiDraftId: 'draft-1', piiApprovalToken: 'approved' }),
    }));
    expect(mockPiiApprove).toHaveBeenCalledTimes(encrypted ? 0 : 1);
    expect(sendPromptRequest.mock.calls[0][0].promptPayload).not.toHaveProperty('chatPiiParameters');
  });

  it('also builds inline preview state from explicit preview requests', async () => {
    const buildPromptRequest = jest.fn().mockReturnValue({
      promptPayload: {
        userId: 'a'.repeat(64),
        chatId: 'chat-1',
        modelId: 'gpt-5.5',
        provider: 'openai',
        message: {
          id: 'msg-1',
          role: 'user',
          content: 'hello',
          createdAt: 123,
        },
      },
      userMessage: {
        id: 'msg-1',
        role: 'user',
        content: 'hello',
        createdAt: 123,
      },
      sanitizedPiiSettings: {
        skipAll: false,
        entities: ['email'],
      },
    });
    mockPiiPreview.mockResolvedValue({
      draftId: 'draft-1',
      draftDigest: 'digest-1',
      expiresAt: Date.now() + 60_000,
      preview: {
        provider: 'openai',
        modelId: 'gpt-5.5',
        cleanPrompt: 'hello <EMAIL_ADDRESS_1>',
        contentForModel: [
          {
            type: 'input_text',
            text: 'hello <EMAIL_ADDRESS_1>',
          },
        ],
        normalizedTools: null,
      },
      piiParameters: {
        '<EMAIL_ADDRESS_1>': 'hello@example.com',
      },
    });

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn().mockResolvedValue('signature'),
      },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatContext.mockReturnValue({
      messages: [],
      status: 'ready',
      dataStream: null,
      chatId: 'chat-1',
      buildPromptRequest,
      sendPromptRequest: jest.fn(),
      stop: jest.fn(),
      loadChat: jest.fn(),
      startNewChat: jest.fn(),
      limitInfo: null,
      entitlementState: null,
      setMessages: jest.fn(),
      streamingChatId: null,
      registerPendingTitle: jest.fn(),
      pendingRequestsReady: true,
      latestPendingRequest: null,
      trackPendingRequest: jest.fn(),
      patchPendingRequest: jest.fn(),
      clearPendingRequest: jest.fn(),
      clearPendingRequestForChat: jest.fn(),
      getPendingRequestForChat: jest.fn(),
      markPendingRequestFailed: jest.fn(),
      resumePendingRequest: jest.fn().mockResolvedValue({
        kind: 'needs_reconcile',
        requestId: 'req-pending',
        chatId: 'chat-2',
      }),
    });

    await act(async () => {
      renderer.create(<ChatScreen />);
    });

    const inputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;
    await act(async () => {
      inputProps.onChangeText('hello');
    });

    const updatedInputProps = mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps;
    await act(async () => {
      updatedInputProps.onRequestPreview?.();
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(mockPiiPreview).toHaveBeenCalled();
    expect(
      (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).previewState
    ).toEqual(
      expect.objectContaining({
        isPreviewing: false,
        isSending: false,
        preview: expect.objectContaining({
          draftId: 'draft-1',
        }),
        draftReq: expect.objectContaining({
          message: expect.objectContaining({
            content: 'hello',
          }),
        }),
      })
    );
  });

  it('looks for earlier values again when the text is changed in the preview', async () => {
    mockUseAccount.mockReturnValue({
      account: { address: '0xabc', signMessage: jest.fn().mockResolvedValue('signature') },
      isAuthenticated: true, isWalletAutoConnecting: false, userHash: 'a'.repeat(64), canSignAuthenticatedRequests: true,
    });
    const buildPromptRequest = jest.fn((content: string) => ({ promptPayload: forInference({
      userId: 'a'.repeat(64), chatId: 'chat-1', modelId: 'gpt-5.5', provider: 'openai', chatPiiParameters: { '<PERSON_1>': 'Rex' },
      message: { id: 'msg-1', role: 'user', content, createdAt: 123 },
    }) }));
    mockUseChatContext.mockReturnValue({ ...mockUseChatContext(), buildPromptRequest });
    await act(async () => { renderer.create(<ChatScreen />); });
    const input = () => mockMultimodalInput.mock.lastCall?.[0] as any;
    await act(async () => { input().onChangeText('Did he eat?'); });
    await act(async () => { await input().onSubmit(); });
    await act(async () => {
      await input().onPreviewRepreview({
        nextDraftText: 'Did Rex eat?', nextSettings: { skipAll: false, entities: ['PERSON'] }, nextKnobs: { redactText: true, redactImage: true, redactPdf: true, redactCsv: true },
        nextModelId: 'gpt-5.5', nextReasoningEffort: 'none',
      });
    });
    expect(mockPiiPreview.mock.calls.map(([request]) => request.chatPiiParameters)).toEqual([{ '<PERSON_1>': '<PERSON_1>' }, { '<PERSON_1>': 'Rex' }]);
  });

  it.each(['PROMPT_NEVER_RECEIVED', 'REQUEST_ABANDONED'])(
    'sends a prompt again under a fresh request id after %s, which tombstones the old one',
    async (code) => {
      const neverRan = Object.assign(new Error('This prompt was not sent. Send it again.'), {
        name: 'PromptFailureError',
        code,
        userMessage: 'This prompt was not sent. Send it again.',
      });
      const sendPromptRequest = jest.fn().mockRejectedValueOnce(neverRan).mockResolvedValueOnce({ mode: 'stream' });
      const buildPromptRequest = jest.fn().mockReturnValue({
        promptPayload: {
          userId: 'a'.repeat(64),
          chatId: 'chat-1',
          modelId: 'gpt-5.5',
          provider: 'openai',
          message: { id: 'msg-1', role: 'user', content: 'hello', createdAt: 123 },
        },
        userMessage: { id: 'msg-1', role: 'user', content: 'hello', createdAt: 123 },
        sanitizedPiiSettings: { skipAll: false, entities: ['email'] },
      });
      mockUseAccount.mockReturnValue({
        account: { address: '0xabc', signMessage: jest.fn() },
        isAuthenticated: true,
        isWalletAutoConnecting: false,
        userHash: 'a'.repeat(64),
        canSignAuthenticatedRequests: true,
      });
      mockUseChatContext.mockReturnValue({
        ...mockUseChatContext(),
        buildPromptRequest,
        sendPromptRequest,
        trackPendingRequest: jest.fn().mockResolvedValue(undefined),
        markPendingRequestFailed: jest.fn().mockResolvedValue(undefined),
      });

      await act(async () => {
        renderer.create(<ChatScreen />);
      });
      await act(async () => {
        (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onChangeText('hello');
      });
      await act(async () => {
        await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onSubmit();
      });
      // First send: the enclave never ran it. The preview stays open to send again.
      await act(async () => {
        await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onPreviewSend();
      });
      await act(async () => {
        await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onPreviewSend();
      });

      expect(sendPromptRequest).toHaveBeenCalledTimes(2);
      const [first, second] = sendPromptRequest.mock.calls.map(([options]) => (options as { requestId: string }).requestId);
      expect(first).toEqual(expect.any(String));
      expect(second).toEqual(expect.any(String));
      expect(second).not.toBe(first);
    }
  );

  it('keeps the request id for a resend after other failures', async () => {
    const sendPromptRequest = jest.fn().mockRejectedValueOnce(new Error('Model unavailable')).mockResolvedValueOnce({ mode: 'stream' });
    mockUseAccount.mockReturnValue({
      account: { address: '0xabc', signMessage: jest.fn() },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    mockUseChatContext.mockReturnValue({
      ...mockUseChatContext(),
      buildPromptRequest: jest.fn().mockReturnValue({
        promptPayload: {
          userId: 'a'.repeat(64),
          chatId: 'chat-1',
          modelId: 'gpt-5.5',
          provider: 'openai',
          message: { id: 'msg-1', role: 'user', content: 'hello', createdAt: 123 },
        },
        userMessage: { id: 'msg-1', role: 'user', content: 'hello', createdAt: 123 },
        sanitizedPiiSettings: { skipAll: false, entities: ['email'] },
      }),
      sendPromptRequest,
      trackPendingRequest: jest.fn().mockResolvedValue(undefined),
      markPendingRequestFailed: jest.fn().mockResolvedValue(undefined),
    });

    await act(async () => {
      renderer.create(<ChatScreen />);
    });
    await act(async () => {
      (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onChangeText('hello');
    });
    await act(async () => {
      await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onSubmit();
    });
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onPreviewSend();
      });
    }
    const ids = sendPromptRequest.mock.calls.map(([options]) => (options as { requestId: string }).requestId);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
  });

  describe('never loses a conversation', () => {
    const signedIn = { account: { address: '0xabc', signMessage: jest.fn().mockResolvedValue('sig') }, isAuthenticated: true, isWalletAutoConnecting: false, userHash: 'a'.repeat(64), canSignAuthenticatedRequests: true };
    const conversation = [
      { id: 'u1', role: 'user', content: 'Write to <PERSON_1>', createdAt: 1, metadata: { piiParameters: { '<PERSON_1>': 'Maria Keller' } } },
      { id: 'a1', role: 'assistant', content: 'Dear Maria Keller', createdAt: 2 },
      { id: 'u2', role: 'user', content: 'Thanks', createdAt: 3 },
      { id: 'a2', role: 'assistant', content: 'You are welcome', createdAt: 4 },
    ];
    const input = () => mockMultimodalInput.mock.lastCall?.[0] as any;
    /** The screen on top of a chat context whose setMessages works. */
    const open = async (overrides: Record<string, unknown> = {}, initial: any[] = conversation) => {
      let tree: renderer.ReactTestRenderer | null = null;
      const chat: any = { ...mockUseChatContext(), clearPendingRequest: jest.fn().mockResolvedValue(undefined), trackPendingRequest: jest.fn().mockResolvedValue({}), messages: initial, ...overrides };
      const show = () => { mockUseChatContext.mockReturnValue({ ...chat }); tree?.update(<ChatScreen />); };
      chat.setMessages = (next: any) => { chat.messages = typeof next === 'function' ? next(chat.messages) : next; };
      mockUseAccount.mockReturnValue(signedIn);
      show();
      await act(async () => { tree = renderer.create(<ChatScreen />); });
      const shows = (text: string) => tree!.root.findAll((node) => node.props?.children === text).length > 0;
      return { chat, shows, show: () => act(async () => { show(); }), press: (label: string) => act(async () => { tree!.root.findAll((node) => typeof node.props?.onPress === 'function' && node.findAll((child) => child.props?.children === label).length > 0).at(-1)!.props.onPress(); }) };
    };

    it('does not start a new chat while an answer is written: this screen saves it', async () => {
      const { chat } = await open({ status: 'streaming' });
      await act(async () => { mockChatDrawer.mock.lastCall![0].onNewChat(); });
      expect(chat.startNewChat).not.toHaveBeenCalled();
      expect(chat.clearPendingRequestForChat).not.toHaveBeenCalled();
    });

    it('puts the conversation back when an edit is canceled', async () => {
      const { chat, show, press } = await open();
      const actions = mockMessageActions.mock.calls.map(([props]) => props).find((props) => props.message.id === 'u1');
      await act(async () => { actions.onEdit(conversation[0]); });
      await show();
      expect(chat.messages).toEqual([]);
      // The question holds labels, and the messages that say what they stand for are cut.
      expect(input().value).toBe('Write to Maria Keller');
      await press('Cancel');
      expect(chat.messages).toEqual(conversation);
      expect(input().value).toBe('');

      // A later edit starts from the conversation as it is then.
      const longer = [...conversation, { id: 'u3', role: 'user', content: 'One more thing', createdAt: 5 }];
      chat.messages = longer;
      await show();
      await act(async () => { mockMessageActions.mock.calls.map(([props]) => props).filter((props) => props.message.id === 'u2').at(-1).onEdit(conversation[2]); });
      await show();
      expect(chat.messages).toEqual(conversation.slice(0, 2));
      await press('Cancel');
      expect(chat.messages).toEqual(longer);
    });

    it('says before an edit is sent how many later messages it replaces', async () => {
      const notice = (replaced: string) => `Sending this edit replaces the question and ${replaced}. They stay saved until the new answer is complete. To keep them, cancel and use Branch instead.`;
      const actionsOf = (id: string) => mockMessageActions.mock.calls.map(([props]) => props).filter((props) => props.message.id === id).at(-1);
      mockUseChatHistoryContext.mockReturnValue({ ...mockUseChatHistoryContext(), encryptedChatV2Enabled: true });
      const { chat, shows, show, press } = await open();
      expect(shows(notice('the 3 messages after it'))).toBe(false);
      await act(async () => { actionsOf('u1').onEdit(conversation[0]); });
      await show();
      // They are off the screen by now.
      expect(chat.messages).toEqual([]);
      expect(shows(notice('the 3 messages after it'))).toBe(true);
      await press('Cancel');
      await show();
      expect(shows(notice('the 3 messages after it'))).toBe(false);
      await act(async () => { actionsOf('u2').onEdit(conversation[2]); });
      await show();
      expect(shows(notice('the message after it'))).toBe(true);
    });

    it('ends the wait for an answer when an earlier question is edited, or its save would delete the cut messages', async () => {
      const pending = { requestId: 'req-3', userId: 'a'.repeat(64), chatId: 'chat-1', status: 'accepted' };
      const { chat } = await open({ getPendingRequestForChat: jest.fn().mockReturnValue(pending) });
      await act(async () => { mockMessageActions.mock.calls.map(([props]) => props).find((props) => props.message.id === 'u1').onEdit(conversation[0]); });
      expect(chat.stop).toHaveBeenCalled();
      expect(chat.clearPendingRequestForChat).toHaveBeenCalledWith('chat-1');
    });

    it('opens a waiting question alone only when the server has no such chat', async () => {
      const userMessage = { id: 'u9', role: 'user', content: 'waiting', createdAt: 9 };
      const pending = { requestId: 'req-9', userId: 'a'.repeat(64), chatId: 'chat-9', status: 'failed', errorInfo: { code: 'CHAT_SAVE_FAILED' }, replayPromptPayload: { chatId: 'chat-9' }, replayUserMessage: userMessage };
      for (const stored of [true, false]) {
        const fetchChat = jest.fn(async (_user: string, _chat: string, onNotStored?: () => void) => { if (!stored) onNotStored?.(); return null; });
        mockUseChatHistoryContext.mockReturnValue({ ...mockUseChatHistoryContext(), encryptedChatV2Enabled: true, fetchChat });
        const { chat, shows } = await open({ loadChat: jest.fn(), getPendingRequestForChat: jest.fn((chatId: string) => (chatId === 'chat-9' ? pending : undefined)) });
        await act(async () => { mockChatDrawer.mock.lastCall![0].onSelectChat('chat-9'); });
        if (stored) {
          expect(chat.loadChat).not.toHaveBeenCalled();
          expect(shows('This chat could not be loaded. Open it again in a moment.')).toBe(true);
        } else {
          expect(chat.loadChat).toHaveBeenCalledWith('chat-9', [userMessage]);
        }
      }
    });

    it('stores a question that is stopped before its first word, and says when a stopped answer is not stored', async () => {
      const notStored = 'Chat storage is unavailable, so your last question is not saved yet. It is saved with your next question in this chat.';
      const waiting = [...conversation, { id: 'u3', role: 'user', content: 'One more thing', createdAt: 5 }];
      for (const fails of [false, true]) {
        const saveEncryptedChatSnapshot = fails ? jest.fn().mockRejectedValue(new Error('503')) : jest.fn().mockResolvedValue(undefined);
        mockUseChatHistoryContext.mockReturnValue({ ...mockUseChatHistoryContext(), encryptedChatV2Enabled: true, saveEncryptedChatSnapshot });
        const { shows } = await open({ status: 'submitted' }, waiting);
        await act(async () => { input().onStop(); });
        // After an edit, the question alone must not delete the turns that it replaces.
        expect(saveEncryptedChatSnapshot).toHaveBeenCalledWith(expect.objectContaining({ chatId: 'chat-1', messages: waiting, onlyAdds: true }));
        expect(shows(notStored)).toBe(fails);
      }
      // The provider could not save the text of a stopped answer.
      const failed = { requestId: 'req-3', chatId: 'chat-1', status: 'failed', errorInfo: { code: 'CHAT_SAVE_FAILED' } };
      const { shows } = await open({ status: 'streaming', getPendingRequestForChat: jest.fn().mockReturnValue(failed) });
      await act(async () => { input().onStop(); });
      expect(shows(notStored)).toBe(true);
    });

    it('asks until the server answers, then sends a question again that never arrived', async () => {
      jest.useFakeTimers();
      const appState = AppState.currentState;
      AppState.currentState = 'active';
      try {
        const question = { id: 'u3', role: 'user', content: 'Asked in a dead spot', createdAt: 5 };
        const promptPayload = { userId: 'a'.repeat(64), chatId: 'chat-1', message: question };
        const pending = {
          requestId: 'req-3', userId: 'a'.repeat(64), chatId: 'chat-1', userMessageId: 'u3', startedAt: 5, updatedAt: 5,
          status: 'reconnecting', requestMode: 'async', retryCount: 0, replayPromptPayload: promptPayload, replayUserMessage: question,
        };
        const noAnswer = { kind: 'needs_reconcile', requestId: 'req-3', chatId: 'chat-1' };
        const resumePendingRequest = jest.fn().mockResolvedValue({ ...noAnswer, confirmedMissing: true })
          .mockResolvedValueOnce(noAnswer).mockResolvedValueOnce(noAnswer);
        const sendPromptRequest = jest.fn().mockResolvedValue({ mode: 'stream', requestId: 'req-3', chatId: 'chat-1' });
        mockUseChatHistoryContext.mockReturnValue({ ...mockUseChatHistoryContext(), encryptedChatV2Enabled: true });
        const { chat } = await open({
          resumePendingRequest, sendPromptRequest, latestPendingRequest: pending, markPendingRequestFailed: jest.fn(),
          getPendingRequestForChat: jest.fn().mockReturnValue(pending), patchPendingRequest: jest.fn().mockResolvedValue(pending),
        });
        await act(async () => { await jest.advanceTimersByTimeAsync(2600); });
        expect(resumePendingRequest).toHaveBeenCalledTimes(2);
        expect(sendPromptRequest).not.toHaveBeenCalled();
        await act(async () => { await jest.advanceTimersByTimeAsync(2600); });
        expect(resumePendingRequest).toHaveBeenCalledTimes(3);
        expect(sendPromptRequest).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'req-3', promptPayload, userMessage: question }));
        expect(chat.clearPendingRequest).toHaveBeenCalledWith('req-3');
        expect(chat.markPendingRequestFailed).not.toHaveBeenCalled();
      } finally {
        AppState.currentState = appState;
        jest.useRealTimers();
      }
    });

    it('adds no more images than one question can carry, and says so', async () => {
      const { shows } = await open({}, []);
      const image = (name: string) => ({ name, type: 'image', dataUrl: `data:image/png;base64,${name}`, mimeType: 'image/png' });
      const csv = { name: 'a.csv', type: 'csv', text: 'a,b', mimeType: 'text/csv' };
      await act(async () => { input().onAddAttachments(['1', '2', '3', '4'].map(image)); });
      await act(async () => { input().onAddAttachments([image('5'), csv, image('6'), image('7')]); });
      expect(input().attachments.map((attachment: { name: string }) => attachment.name)).toEqual(['1', '2', '3', '4', '5', 'a.csv']);
      expect(shows('Only 5 images can go with one question, so 2 were not added.')).toBe(true);
    });

    it('keeps the reviewed draft when the server refuses the prompt', async () => {
      const promptPayload = { userId: 'a'.repeat(64), chatId: 'chat-1', modelId: 'gpt-5.5', provider: 'openai', message: { id: 'u1', role: 'user', content: 'hello', createdAt: 123 } };
      const { chat } = await open({
        buildPromptRequest: jest.fn().mockReturnValue({ promptPayload, userMessage: promptPayload.message, sanitizedPiiSettings: { skipAll: false, entities: ['email'] } }),
        sendPromptRequest: jest.fn().mockResolvedValue({ mode: 'not_sent', requestId: 'req-1', chatId: 'chat-1' }),
      }, []);
      await act(async () => { input().onChangeText('hello'); });
      await act(async () => { await input().onSubmit(); });
      await act(async () => { await input().onPreviewSend(); });
      expect(chat.sendPromptRequest).toHaveBeenCalledTimes(1);
      expect(input()).toMatchObject({ value: 'hello', previewState: { isSending: false } });
      expect(chat.clearPendingRequest).toHaveBeenCalled();
    });
  });

  it('does not recover a prompt it is still sending', async () => {
    let pending: Record<string, unknown> | null = null;
    let tree: renderer.ReactTestRenderer;
    const resumePendingRequest = jest.fn().mockResolvedValue({ kind: 'needs_reconcile', requestId: 'x', chatId: 'x' });
    const base = mockUseChatContext();
    mockUseAccount.mockReturnValue({
      account: { address: '0xabc', signMessage: jest.fn() },
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      userHash: 'a'.repeat(64),
      canSignAuthenticatedRequests: true,
    });
    const trackPendingRequest = jest.fn(async (request: Record<string, unknown>) => {
      pending = { ...request, userId: 'a'.repeat(64), status: 'pending' };
    });
    let finishSending: (result: { mode: string }) => void = () => {};
    const sendPromptRequest = jest.fn(() => new Promise<{ mode: string }>((resolve) => {
      finishSending = resolve;
    }));
    mockUseChatContext.mockImplementation(() => ({
      ...base,
      buildPromptRequest: jest.fn().mockReturnValue({
        promptPayload: {
          userId: 'a'.repeat(64),
          chatId: 'chat-1',
          modelId: 'gpt-5.5',
          provider: 'openai',
          message: { id: 'msg-1', role: 'user', content: 'hello', createdAt: 123 },
        },
        userMessage: { id: 'msg-1', role: 'user', content: 'hello', createdAt: 123 },
        sanitizedPiiSettings: { skipAll: false, entities: ['email'] },
      }),
      latestPendingRequest: pending,
      getPendingRequestForChat: () => pending,
      sendPromptRequest,
      trackPendingRequest,
      resumePendingRequest,
      clearPendingRequest: jest.fn(async () => {
        pending = null;
      }),
    }));

    await act(async () => {
      tree = renderer.create(<ChatScreen />);
    });
    await act(async () => {
      (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onChangeText('hello');
    });
    await act(async () => {
      await (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onSubmit();
    });
    let sent: Promise<void> | undefined;
    await act(async () => {
      sent = (mockMultimodalInput.mock.lastCall?.[0] as MockMultimodalInputProps).onPreviewSend();
    });
    // The saved pending request reaches the screen while the prompt is still going out.
    await act(async () => tree.update(<ChatScreen />));
    expect(pending).not.toBeNull();
    expect(resumePendingRequest).not.toHaveBeenCalled();
    await act(async () => {
      finishSending({ mode: 'stream' });
      await sent;
    });

    expect(trackPendingRequest).toHaveBeenCalledTimes(1);
    expect(sendPromptRequest).toHaveBeenCalledTimes(1);
    expect(resumePendingRequest).not.toHaveBeenCalled();
  });
});
