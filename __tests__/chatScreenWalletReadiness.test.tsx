import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';
import ChatScreen from '../app/chat';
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
  buildTeeEnclaveUrl: jest.fn((path: string) => `https://tee.test${path}`),
  MAX_PDF_PAGES: 5,
}));

jest.mock('@/components/chat/MultimodalInput', () => ({
  MultimodalInput: (props: unknown) => mockMultimodalInput(props),
}));
jest.mock('@/components/AuthSheet', () => ({
  AuthSheet: () => null,
}));

jest.mock('@/components/chat/Message', () => ({ Message: () => null }));
jest.mock('@/components/chat/ThinkingMessage', () => ({ ThinkingMessage: () => null }));
jest.mock('@/components/chat/MessageActions', () => ({ MessageActions: () => null }));
jest.mock('@/components/chat/Greeting', () => ({ Greeting: () => null }));
jest.mock('@/components/chat/ModelSelector', () => ({ ModelSelector: () => null }));
jest.mock('@/components/chat/PiiSettingsModal', () => ({ PiiSettingsModal: () => null }));
jest.mock('@/components/pii/PiiApprovalModal', () => ({ PiiApprovalModal: () => null }));
jest.mock('@/components/PryvLogo', () => ({ PryvLogo: () => null }));
jest.mock('@/components/ChatDrawer', () => ({ ChatDrawer: () => null }));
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

  it('keeps paid Stripe users send-enabled while subscription status refreshes', () => {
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
    mockUseSubscriptionContext.mockReturnValue({
      subscription: {
        hasSubscription: true,
        provider: 'stripe',
        tier: 'pro',
        status: 'active',
      },
      checking: true,
      isLoading: true,
    });

    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<ChatScreen />);
    });

    expect(mockMultimodalInput).toHaveBeenCalled();
    expect(mockMultimodalInput.mock.lastCall?.[0]).toMatchObject({
      disabled: false,
      sendDisabled: false,
    });
    expect(JSON.stringify(tree!.toJSON())).not.toContain(
      'Checking your subscription status'
    );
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

  it('sends immediately without auto-previewing when preview has not been requested', async () => {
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

    expect(sendPromptRequest).toHaveBeenCalled();
    expect(mockPiiPreview).not.toHaveBeenCalled();
  });

  it('builds inline preview state only from explicit preview requests', async () => {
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
});
