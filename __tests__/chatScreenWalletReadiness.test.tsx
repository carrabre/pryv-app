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

type MockMultimodalInputProps = {
  onChangeText: (text: string) => void;
  onSubmit: (attachments: unknown[], webSearch: boolean) => Promise<void>;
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
  SettingsIcon: () => null,
  SunIcon: () => null,
  MoonIcon: () => null,
  MenuIcon: () => null,
  PlusIcon: () => null,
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

jest.mock('@/utils/diagnostics', () => ({
  diagLog: jest.fn(),
}));

describe('ChatScreen wallet readiness', () => {
  let appStateListener: ((state: string) => void) | null = null;
  let originalFetch: typeof global.fetch | undefined;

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
        requireApproval: false,
      },
      isLoading: false,
      toggleSkipAll: jest.fn(),
      toggleEntity: jest.fn(),
      toggleRequireApproval: jest.fn(),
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
      subscription: null,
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

  it('converts recoverable transport interruptions into a clear retryable error on send', async () => {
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
        modelId: 'gpt-5.4',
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
        requireApproval: false,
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
      await submit([], false);
    });

    expect(trackPendingRequest).toHaveBeenCalled();
    expect(patchPendingRequest).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'reconnecting' })
    );
    expect(markPendingRequestFailed).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        userMessage: 'Connection interrupted. Please retry.',
        rawMessage: 'Network request failed',
      })
    );
    expect(JSON.stringify(tree!.toJSON())).toContain('Connection interrupted. Please retry.');
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Generating');
  });

  it('shows a normalized retryable error instead of the raw network error text', async () => {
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
    const trackPendingRequest = jest.fn().mockResolvedValue(undefined);
    const patchPendingRequest = jest.fn().mockResolvedValue(undefined);
    const markPendingRequestFailed = jest.fn().mockResolvedValue(undefined);
    const buildPromptRequest = jest.fn().mockReturnValue({
      promptPayload: {
        userId: 'a'.repeat(64),
        chatId: 'chat-1',
        modelId: 'gpt-5.4',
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
        requireApproval: false,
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
      await updatedInputProps.onSubmit([], false);
    });

    expect(trackPendingRequest).toHaveBeenCalled();
    expect(patchPendingRequest).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'reconnecting' })
    );
    expect(markPendingRequestFailed).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        userMessage: 'Connection interrupted. Please retry.',
        rawMessage: 'Network request failed',
      })
    );
    expect(JSON.stringify(tree!.toJSON())).toContain('Connection interrupted. Please retry.');
    expect(JSON.stringify(tree!.toJSON())).not.toContain('Error: Network request failed');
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
    });

    await act(async () => {
      tree!.update(<ChatScreen />);
      await Promise.resolve();
    });

    expect(JSON.stringify(tree!.toJSON())).not.toContain('Generating');
  });
});
