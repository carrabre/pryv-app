import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';
import ChatScreen from '../app/chat';

const mockAddEventListener = jest.fn(() => ({ remove: jest.fn() }));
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
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(AppState, 'addEventListener').mockImplementation(
      mockAddEventListener as typeof AppState.addEventListener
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
    });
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
});
