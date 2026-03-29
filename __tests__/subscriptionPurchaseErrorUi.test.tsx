import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Alert, TouchableOpacity } from 'react-native';

import { AccountPanel } from '@/components/chat/AccountPanel';
import { SubscriptionScreen } from '@/screens/SubscriptionScreen';
import {
  APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  getExistingSubscriptionMessage,
  SUBSCRIPTION_PRODUCTS,
} from '@/subscriptions/constants';

const mockUseRouter = jest.fn();
const mockUseAccount = jest.fn();
const mockUseSubscriptionContext = jest.fn();
const mockUseThemeColor = jest.fn();
const mockUseTheme = jest.fn();
const mockUseChatHistoryContext = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => mockUseRouter(),
}));

jest.mock('@/providers/AccountProvider', () => ({
  useAccount: () => mockUseAccount(),
}));

jest.mock('@/providers/SubscriptionProvider', () => ({
  useSubscriptionContext: () => mockUseSubscriptionContext(),
}));

jest.mock('@/providers/ThemeProvider', () => ({
  useTheme: () => mockUseTheme(),
}));

jest.mock('@/providers/ChatHistoryProvider', () => ({
  useChatHistoryContext: () => mockUseChatHistoryContext(),
}));

jest.mock('@/hooks/useThemeColor', () => ({
  useThemeColor: (...args: unknown[]) => mockUseThemeColor(...args),
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: {
    show: jest.fn(),
  },
}));

jest.mock('@/utils/haptics', () => ({
  hapticLight: jest.fn(),
}));

jest.mock('@/components/DeleteAccountButton', () => ({
  DeleteAccountButton: () => null,
}));

jest.mock('@/components/chat/PryvBrandBall', () => ({
  PryvBrandBall: () => null,
}));

jest.mock('@/components/icons', () => ({
  CheckIcon: () => null,
  ChevronDownIcon: () => null,
  CopyIcon: () => null,
  LogOutIcon: () => null,
  LockIcon: () => null,
  MoonIcon: () => null,
  RefreshIcon: () => null,
  SettingsIcon: () => null,
  SunIcon: () => null,
  XIcon: () => null,
}));

jest.mock('@/components/LottieLoading', () => ({
  LottieLoading: () => null,
}));

jest.mock('@/components/LoadingScreen', () => ({
  LoadingScreen: () => null,
}));

const freeStatus = {
  hasSubscription: false,
  tier: 'free' as const,
  isActive: false,
  usdLeftInPeriod: 0,
  usdSpentInPeriod: 0,
  maxUsdSpent: 0,
  updatedAt: undefined,
};

const createSubscriptionContext = (
  subscribeImpl?: jest.Mock,
  billingError = APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  manageSubscriptionImpl?: jest.Mock
) => ({
  subscription: null,
  status: freeStatus,
  loading: false,
  checking: false,
  error: billingError,
  provider: 'apple' as const,
  productCatalog: SUBSCRIPTION_PRODUCTS,
  diagnostics: null,
  isSubscribed: false,
  isLoading: false,
  subscribe:
    subscribeImpl ??
    jest.fn().mockResolvedValue('error'),
  manageSubscription: manageSubscriptionImpl ?? jest.fn(),
  refresh: jest.fn(),
  restorePurchases: jest.fn(),
});

const renderText = (node: unknown): string => {
  if (typeof node === 'string') {
    return node;
  }
  if (!node || typeof node !== 'object' || !('children' in node)) {
    return '';
  }

  return (node.children as unknown[])
    .map((child) => renderText(child))
    .join('');
};

const findTouchableByText = (
  root: renderer.ReactTestRenderer['root'],
  text: string
) => {
  const match = root
    .findAllByType(TouchableOpacity)
    .find((node) => renderText(node).includes(text));

  if (!match) {
    throw new Error(`Unable to find touchable with text: ${text}`);
  }

  return match;
};

describe('subscription purchase error UI', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    mockUseRouter.mockReturnValue({
      back: jest.fn(),
      replace: jest.fn(),
      push: jest.fn(),
    });
    mockUseThemeColor.mockReturnValue('#123456');
    mockUseTheme.mockReturnValue({
      themeMode: 'light',
      setThemeMode: jest.fn(),
    });
    mockUseChatHistoryContext.mockReturnValue({
      deleteAllChats: jest.fn(),
    });
  });

  afterEach(() => {
    alertSpy.mockRestore();
  });

  it('shows a visible purchase error on the subscription screen when subscribe resolves error', async () => {
    const subscribe = jest.fn().mockResolvedValue('error');
    const refreshUser = jest.fn();

    mockUseAccount.mockReturnValue({
      account: { address: '0xabc' },
      userHash: 'a'.repeat(64),
      hasResolvedAuth: true,
      isAuthenticated: true,
      canSignAuthenticatedRequests: true,
      isLoading: false,
      refreshUser,
    });
    mockUseSubscriptionContext.mockReturnValue(createSubscriptionContext(subscribe));

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<SubscriptionScreen />);
    });

    const purchaseBasic = findTouchableByText(tree!.root, 'Purchase Basic');
    await act(async () => {
      purchaseBasic.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(subscribe).toHaveBeenCalledWith({ tier: 'basic', priceId: undefined });
    expect(refreshUser).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Purchase Not Confirmed',
      APPLE_PURCHASE_SYNC_PENDING_MESSAGE
    );
  });

  it('renders the billing error and alerts from the account panel when subscribe resolves error', async () => {
    const subscribe = jest.fn().mockResolvedValue('error');

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      canSignAuthenticatedRequests: true,
      isAuthenticated: true,
      logout: jest.fn(),
      refreshUser: jest.fn(),
      user: null,
      userHash: 'a'.repeat(64),
      walletAddressDisplayString: '0xabc...1234',
    });
    mockUseSubscriptionContext.mockReturnValue(createSubscriptionContext(subscribe));

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    expect(renderText(tree!.root)).toContain(APPLE_PURCHASE_SYNC_PENDING_MESSAGE);

    const purchaseBasic = findTouchableByText(tree!.root, 'Purchase Basic');
    await act(async () => {
      purchaseBasic.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(subscribe).toHaveBeenCalledWith({ tier: 'basic' });
    expect(alertSpy).toHaveBeenCalledWith(
      'Purchase Not Confirmed',
      APPLE_PURCHASE_SYNC_PENDING_MESSAGE
    );
  });

  it('shows the current billing error in the account panel purchase alert when subscribe resolves error', async () => {
    const subscribe = jest.fn().mockResolvedValue('error');
    const billingError =
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build and try Restore Purchases again.';

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      canSignAuthenticatedRequests: true,
      isAuthenticated: true,
      logout: jest.fn(),
      refreshUser: jest.fn(),
      user: null,
      userHash: 'a'.repeat(64),
      walletAddressDisplayString: '0xabc...1234',
    });
    mockUseSubscriptionContext.mockReturnValue(
      createSubscriptionContext(subscribe, billingError)
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const purchaseBasic = findTouchableByText(tree!.root, 'Purchase Basic');
    await act(async () => {
      purchaseBasic.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(alertSpy).toHaveBeenCalledWith('Purchase Not Confirmed', billingError);
  });

  it('shows Apple management recovery on the subscription screen when billing is stuck', async () => {
    const subscribe = jest.fn().mockResolvedValue('error');
    const manageSubscription = jest.fn().mockResolvedValue(undefined);
    const billingError =
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build and try Restore Purchases again.';

    mockUseAccount.mockReturnValue({
      account: { address: '0xabc' },
      userHash: 'a'.repeat(64),
      hasResolvedAuth: true,
      isAuthenticated: true,
      canSignAuthenticatedRequests: true,
      isLoading: false,
      refreshUser: jest.fn(),
    });
    mockUseSubscriptionContext.mockReturnValue(
      createSubscriptionContext(subscribe, billingError, manageSubscription)
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<SubscriptionScreen />);
    });

    const manageButton = findTouchableByText(tree!.root, 'Manage on Apple');
    await act(async () => {
      manageButton.props.onPress();
      await Promise.resolve();
    });

    expect(manageSubscription).toHaveBeenCalledTimes(1);
  });

  it('shows Apple management recovery in the account panel when billing is stuck', async () => {
    const subscribe = jest.fn().mockResolvedValue('error');
    const manageSubscription = jest.fn().mockResolvedValue(undefined);
    const billingError =
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build and try Restore Purchases again.';

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      canSignAuthenticatedRequests: true,
      isAuthenticated: true,
      logout: jest.fn(),
      refreshUser: jest.fn(),
      user: null,
      userHash: 'a'.repeat(64),
      walletAddressDisplayString: '0xabc...1234',
    });
    mockUseSubscriptionContext.mockReturnValue(
      createSubscriptionContext(subscribe, billingError, manageSubscription)
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const manageButton = findTouchableByText(tree!.root, 'Manage on Apple');
    await act(async () => {
      manageButton.props.onPress();
      await Promise.resolve();
    });

    expect(manageSubscription).toHaveBeenCalledTimes(1);
  });

  it('shows a duplicate-subscription alert title on the subscription screen when subscribe throws an active subscription error', async () => {
    const subscribe = jest
      .fn()
      .mockRejectedValue(new Error(getExistingSubscriptionMessage('stripe')));
    const refreshUser = jest.fn();

    mockUseAccount.mockReturnValue({
      account: { address: '0xabc' },
      userHash: 'a'.repeat(64),
      hasResolvedAuth: true,
      isAuthenticated: true,
      canSignAuthenticatedRequests: true,
      isLoading: false,
      refreshUser,
    });
    mockUseSubscriptionContext.mockReturnValue(createSubscriptionContext(subscribe));

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<SubscriptionScreen />);
    });

    const purchaseBasic = findTouchableByText(tree!.root, 'Purchase Basic');
    await act(async () => {
      purchaseBasic.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(alertSpy).toHaveBeenCalledWith(
      'Subscription already active',
      getExistingSubscriptionMessage('stripe')
    );
  });

  it('shows a duplicate-subscription alert title from the account panel when subscribe throws an active subscription error', async () => {
    const subscribe = jest
      .fn()
      .mockRejectedValue(new Error(getExistingSubscriptionMessage('apple')));

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      canSignAuthenticatedRequests: true,
      isAuthenticated: true,
      logout: jest.fn(),
      refreshUser: jest.fn(),
      user: null,
      userHash: 'a'.repeat(64),
      walletAddressDisplayString: '0xabc...1234',
    });
    mockUseSubscriptionContext.mockReturnValue(createSubscriptionContext(subscribe));

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const purchaseBasic = findTouchableByText(tree!.root, 'Purchase Basic');
    await act(async () => {
      purchaseBasic.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(alertSpy).toHaveBeenCalledWith(
      'Subscription already active',
      getExistingSubscriptionMessage('apple')
    );
  });
});
