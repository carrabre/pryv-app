import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Alert, RefreshControl, TouchableOpacity } from 'react-native';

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
const mockArrowUpRightIcon = jest.fn(() => null);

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
  ArrowUpRightIcon: () => mockArrowUpRightIcon(),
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
  manageSubscriptionImpl?: jest.Mock,
  refreshImpl?: jest.Mock,
  restorePurchasesImpl?: jest.Mock,
  subscriptionOverride?: Record<string, unknown> | null
) => ({
  subscription: subscriptionOverride ?? null,
  status: subscriptionOverride ?? freeStatus,
  loading: false,
  checking: false,
  error: billingError,
  provider: (subscriptionOverride?.provider as 'apple' | 'stripe' | undefined) ?? 'apple',
  productCatalog: SUBSCRIPTION_PRODUCTS,
  diagnostics: null,
  isSubscribed: Boolean(subscriptionOverride?.hasSubscription),
  isLoading: false,
  subscribe:
    subscribeImpl ??
    jest.fn().mockResolvedValue('error'),
  manageSubscription: manageSubscriptionImpl ?? jest.fn(),
  refresh: refreshImpl ?? jest.fn(),
  restorePurchases: restorePurchasesImpl ?? jest.fn(),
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
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build, then refresh again.';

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
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build, then refresh again.';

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

    expect(renderText(tree!.root)).not.toContain('Restore Purchases');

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
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build, then refresh again.';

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

  it('keeps manage subscription directly below refresh in the account panel', async () => {
    const activeAppleStatus = {
      hasSubscription: true,
      provider: 'apple' as const,
      status: 'active',
      tier: 'basic' as const,
      currentPeriodEnd: 1_800_000_000,
      expiresAt: 1_800_000_000,
      willAutoRenew: true,
      isActive: true,
      usdLeftInPeriod: 0,
      usdSpentInPeriod: 0,
      maxUsdSpent: 0,
    };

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
      createSubscriptionContext(
        jest.fn().mockResolvedValue('success'),
        null as unknown as string,
        jest.fn(),
        jest.fn(),
        jest.fn(),
        activeAppleStatus
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const actionTexts = tree!.root.findAllByType(TouchableOpacity).map((node) => renderText(node));
    const refreshIndex = actionTexts.findIndex((text) => text.includes('Refresh'));
    const manageIndex = actionTexts.findIndex((text) => text.includes('Manage Subscription'));

    expect(refreshIndex).toBeGreaterThanOrEqual(0);
    expect(manageIndex).toBe(refreshIndex + 1);
  });

  it('pull-to-refresh on the subscription screen runs Apple recovery and a live refresh', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    const restorePurchases = jest.fn().mockResolvedValue(undefined);
    const refreshUser = jest.fn().mockResolvedValue(undefined);

    mockUseAccount.mockReturnValue({
      account: { address: '0xabc' },
      userHash: 'a'.repeat(64),
      hasResolvedAuth: true,
      isAuthenticated: true,
      canSignAuthenticatedRequests: true,
      isLoading: false,
      refreshUser,
    });
    mockUseSubscriptionContext.mockReturnValue(
      createSubscriptionContext(
        jest.fn().mockResolvedValue('error'),
        APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
        jest.fn(),
        refresh,
        restorePurchases
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<SubscriptionScreen />);
    });

    const refreshControl = tree!.root.findByType(RefreshControl);
    await act(async () => {
      refreshControl.props.onRefresh();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(restorePurchases).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith({ live: true });
    expect(refreshUser).toHaveBeenCalledTimes(1);
  });

  it('shows Apple cancellation clearly for subscriptions that will not auto-renew', async () => {
    const activeAppleStatus = {
      hasSubscription: true,
      provider: 'apple' as const,
      status: 'active',
      tier: 'pro' as const,
      currentPeriodEnd: 1_800_000_000,
      expiresAt: 1_800_000_000,
      willAutoRenew: false,
      will_auto_renew: false,
      cancelAtPeriodEnd: true,
      cancel_at_period_end: true,
      isActive: true,
      usdLeftInPeriod: 0,
      usdSpentInPeriod: 0,
      maxUsdSpent: 0,
    };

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
      createSubscriptionContext(
        jest.fn().mockResolvedValue('success'),
        null as unknown as string,
        jest.fn(),
        jest.fn(),
        jest.fn(),
        activeAppleStatus
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<SubscriptionScreen />);
    });

    const screenText = renderText(tree!.root);
    expect(screenText).toContain('Apple cancellation confirmed');
    expect(screenText).toContain('Your Apple subscription has been canceled.');
    expect(screenText).toContain('Access until');
    expect(screenText).not.toContain('Cancels on');
  });

  it('shows an explicit Apple cancellation notice on the account panel when access continues until period end', async () => {
    const activeAppleStatus = {
      hasSubscription: true,
      provider: 'apple' as const,
      status: 'active',
      tier: 'pro' as const,
      currentPeriodEnd: 1_800_000_000,
      expiresAt: 1_800_000_000,
      willAutoRenew: false,
      will_auto_renew: false,
      cancelAtPeriodEnd: true,
      cancel_at_period_end: true,
      isActive: true,
      usdLeftInPeriod: 0,
      usdSpentInPeriod: 0,
      maxUsdSpent: 0,
    };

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
      createSubscriptionContext(
        jest.fn().mockResolvedValue('success'),
        null as unknown as string,
        jest.fn(),
        jest.fn(),
        jest.fn(),
        activeAppleStatus
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const panelText = renderText(tree!.root);
    expect(panelText).toContain('Apple cancellation confirmed');
    expect(panelText).toContain('Your Apple subscription has been canceled.');
    expect(panelText).toContain('Status');
    expect(panelText).toContain('Cancelling at period end');
    expect(panelText).toContain('Access until');
    expect(panelText).not.toContain('Cancels on');
  });

  it('shows a separate cancellation row on the account panel when cancel date differs from access-until date', async () => {
    const activeAppleStatus = {
      hasSubscription: true,
      provider: 'apple' as const,
      status: 'active',
      tier: 'basic' as const,
      currentPeriodEnd: 1_800_000_000,
      expiresAt: 1_800_000_000,
      cancelAt: 1_799_000_000,
      cancel_at: 1_799_000_000,
      willAutoRenew: false,
      will_auto_renew: false,
      cancelAtPeriodEnd: true,
      cancel_at_period_end: true,
      isActive: true,
      usdLeftInPeriod: 0,
      usdSpentInPeriod: 0,
      maxUsdSpent: 0,
    };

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
      createSubscriptionContext(
        jest.fn().mockResolvedValue('success'),
        null as unknown as string,
        jest.fn(),
        jest.fn(),
        jest.fn(),
        activeAppleStatus
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    expect(renderText(tree!.root)).toContain('Cancels on');
  });

  it('keeps delete my account below delete all chats and uses the Pryv site external-link icon', async () => {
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

    const actionTexts = tree!.root.findAllByType(TouchableOpacity).map((node) => renderText(node));
    const deleteAllChatsIndex = actionTexts.findIndex((text) => text.includes('Delete all chats'));
    const deleteMyAccountIndex = actionTexts.findIndex((text) => text.includes('Delete my account'));

    expect(deleteAllChatsIndex).toBeGreaterThanOrEqual(0);
    expect(deleteMyAccountIndex).toBe(deleteAllChatsIndex + 1);
    expect(mockArrowUpRightIcon).toHaveBeenCalled();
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
