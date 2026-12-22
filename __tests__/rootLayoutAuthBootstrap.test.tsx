import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockUseRouter = jest.fn();
const mockUseSegments = jest.fn();
const mockUseAccount = jest.fn();
const mockUseTheme = jest.fn();
const mockUseSubscriptionContext = jest.fn();

let router: {
  push: jest.Mock;
  replace: jest.Mock;
};

jest.mock('expo-font', () => ({
  useFonts: () => [true],
}));

jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(),
  hideAsync: jest.fn(),
}));

jest.mock('expo-linking', () => ({
  parse: jest.fn(() => ({})),
  addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  getInitialURL: jest.fn(async () => null),
}));

jest.mock('expo-router', () => ({
  Stack: Object.assign(
    ({ children }: { children: React.ReactNode }) => children,
    {
      Screen: () => null,
    }
  ),
  useRouter: () => mockUseRouter(),
  useSegments: () => mockUseSegments(),
}));

jest.mock('@/providers/AccountProvider', () => ({
  useAccount: () => mockUseAccount(),
  AccountProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/providers/ThemeProvider', () => ({
  useTheme: () => mockUseTheme(),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/providers/SubscriptionProvider', () => ({
  SubscriptionProvider: ({ children }: { children: React.ReactNode }) => children,
  useSubscriptionContext: () => mockUseSubscriptionContext(),
}));

jest.mock('@/providers/ChatHistoryProvider', () => ({
  ChatHistoryProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/providers/ChatProvider', () => ({
  ChatProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/providers/NotificationsProvider', () => ({
  NotificationsProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/hooks/useSpeechToTextPreload', () => ({
  useSpeechToTextPreload: jest.fn(),
}));

jest.mock('@/components/LoadingScreen', () => ({
  LoadingScreen: () => require('react').createElement('LoadingScreen', { testID: 'loading-screen' }),
}));

jest.mock('@/components/ErrorScreen', () => ({
  ErrorScreen: () => 'error-screen',
}));

jest.mock('react-native-toast-message', () => () => null);

const { RootLayoutNav } = require('../app/_layout');

describe('RootLayoutNav auth bootstrap gating', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    router = {
      push: jest.fn(),
      replace: jest.fn(),
    };
    mockUseRouter.mockReturnValue(router);
    mockUseSegments.mockReturnValue(['chat']);
    mockUseTheme.mockReturnValue({
      colorScheme: 'dark',
    });
    mockUseSubscriptionContext.mockReturnValue({
      refresh: jest.fn(),
    });
  });

  it('shows the loading screen while cached auth is still resolving wallet bootstrap', () => {
    mockUseAccount.mockReturnValue({
      hasResolvedAuth: false,
      isAuthenticated: true,
      error: null,
      refreshUser: jest.fn(),
    });

    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<RootLayoutNav />);
    });

    expect(tree!.root.findByProps({ testID: 'loading-screen' })).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('routes authenticated users away from login once auth bootstrap has resolved', () => {
    const replace = jest.fn();
    mockUseRouter.mockReturnValue({
      push: jest.fn(),
      replace,
    });
    mockUseSegments.mockReturnValue(['login']);
    mockUseAccount.mockReturnValue({
      hasResolvedAuth: true,
      isAuthenticated: true,
      error: null,
      refreshUser: jest.fn(),
    });

    act(() => {
      renderer.create(<RootLayoutNav />);
    });

    expect(replace).toHaveBeenCalledWith('/chat');
  });

  it('keeps the open chat when only a refresh of the account fails', () => {
    const show = (user: object | null) => {
      mockUseAccount.mockReturnValue({ hasResolvedAuth: true, isAuthenticated: true, error: 'Failed to fetch user (503)', refreshUser: jest.fn(), user });
      let tree: renderer.ReactTestRenderer;
      act(() => { tree = renderer.create(<RootLayoutNav />); });
      return JSON.stringify(tree!.toJSON()).includes('error-screen');
    };
    expect(show({ id: 'user-1' })).toBe(false);
    expect(show(null)).toBe(true); // nothing was loaded yet, so there is nothing to keep
  });
});
