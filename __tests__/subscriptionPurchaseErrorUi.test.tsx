import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Alert, AppState, Platform, RefreshControl, Text, TouchableOpacity } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import {
  AccountPanel,
} from '@/components/chat/AccountPanel';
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

const mockSignOutWarning = jest.fn();
const mockForgetDeletedAccount = jest.fn();
const mockDeleteUserAccount = jest.fn();

jest.mock('@/lib/auth/clerkAccount', () => ({ deleteSignInRecord: jest.fn(async () => {}) }));

jest.mock('@/lib/chat/accountKeysClient', () => ({
  ...jest.requireActual('@/lib/chat/accountKeysClient'),
  signOutWarning: (...args: unknown[]) => mockSignOutWarning(...args),
  forgetDeletedAccount: (...args: unknown[]) => mockForgetDeletedAccount(...args),
}));

jest.mock('@/services/accountDeletion', () => ({
  ...jest.requireActual('@/services/accountDeletion'),
  deleteUserAccount: (...args: unknown[]) => mockDeleteUserAccount(...args),
}));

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
  billingError: string | null = APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  manageSubscriptionImpl?: jest.Mock,
  refreshImpl?: jest.Mock,
  restorePurchasesImpl?: jest.Mock,
  subscriptionOverride?: Record<string, unknown> | null,
  productCatalogOverride = SUBSCRIPTION_PRODUCTS
) => ({
  subscription: subscriptionOverride ?? null,
  status: subscriptionOverride ?? freeStatus,
  loading: false,
  checking: false,
  error: billingError,
  provider: (subscriptionOverride?.provider as 'apple' | 'stripe' | undefined) ?? 'apple',
  productCatalog: productCatalogOverride,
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
      chatHistory: [],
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

    const screenText = renderText(tree!.root);
    expect(screenText).toContain('$13.99 / month');
    expect(screenText).toContain('Billed monthly');
    expect(screenText).not.toContain('Billed every 1 Month');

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

    expect(renderText(tree!.root)).toContain('Restore Purchases');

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

  it('keeps App Store prices out of both Android purchase screens when Stripe is unavailable', async () => {
    const os = Platform.OS;
    try {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      mockUseAccount.mockReturnValue({
        account: { address: '0xabc', signMessage: jest.fn() },
        canSignAuthenticatedRequests: true,
        hasResolvedAuth: true,
        isAuthenticated: true,
        userHash: 'a'.repeat(64),
      });
      mockUseSubscriptionContext.mockReturnValue({
        ...createSubscriptionContext(undefined, null),
        provider: 'unknown',
        productCatalog: [],
      });
      let tree: renderer.ReactTestRenderer;
      await act(async () => {
        tree = renderer.create(
          <>
            <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
            <SubscriptionScreen />
          </>
        );
      });
      const text = renderText(tree!.root);
      expect(text.match(/Monthly prices unavailable/g)).toHaveLength(2);
      expect(text).not.toContain('$13.99');
      expect(text).not.toContain('$29.99');
      act(() => tree!.unmount());
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
    }
  });

  it('shows Apple plans unavailable instead of fallback Apple purchase buttons in the account panel', async () => {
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
        jest.fn().mockResolvedValue('error'),
        null,
        jest.fn(),
        jest.fn(),
        jest.fn(),
        null,
        []
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const panelText = renderText(tree!.root);
    expect(panelText).toContain('Apple plans unavailable');
    expect(panelText).toContain(
      'Pryv could not load any backend-approved App Store subscriptions for this device.'
    );
    expect(panelText).not.toContain('Purchase Basic');
    expect(panelText).not.toContain('Purchase Pro');
    expect(() => findTouchableByText(tree!.root, 'Refresh')).not.toThrow();
    expect(panelText).not.toContain('Manage on Apple');
  });

  it('renders only the StoreKit-backed Apple plans returned in the account panel', async () => {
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
        jest.fn().mockResolvedValue('error'),
        null,
        jest.fn(),
        jest.fn(),
        jest.fn(),
        null,
        [SUBSCRIPTION_PRODUCTS[0]]
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    expect(() => findTouchableByText(tree!.root, 'Purchase Basic')).not.toThrow();
    expect(() => findTouchableByText(tree!.root, 'Purchase Pro')).toThrow();
    expect(renderText(tree!.root)).not.toContain('Apple plans unavailable');
  });

  it('keeps Apple billing recovery actions grouped before manage in the account panel', async () => {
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
    const restoreIndex = actionTexts.findIndex((text) => text.includes('Restore Purchases'));
    const manageIndex = actionTexts.findIndex((text) => text.includes('Manage on Apple'));

    expect(refreshIndex).toBeGreaterThanOrEqual(0);
    expect(restoreIndex).toBe(refreshIndex + 1);
    expect(manageIndex).toBe(restoreIndex + 1);
  });

  it('runs Apple restore from the visible account panel restore button', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    const restorePurchases = jest.fn().mockResolvedValue(undefined);
    const refreshUser = jest.fn().mockResolvedValue(undefined);

    mockUseAccount.mockReturnValue({
      account: {
        address: '0xabc',
        signMessage: jest.fn(),
      },
      canSignAuthenticatedRequests: true,
      isAuthenticated: true,
      logout: jest.fn(),
      refreshUser,
      user: null,
      userHash: 'a'.repeat(64),
      walletAddressDisplayString: '0xabc...1234',
    });
    mockUseSubscriptionContext.mockReturnValue(
      createSubscriptionContext(
        jest.fn().mockResolvedValue('error'),
        null as unknown as string,
        jest.fn(),
        refresh,
        restorePurchases
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const restoreButton = findTouchableByText(tree!.root, 'Restore Purchases');
    await act(async () => {
      restoreButton.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(restorePurchases).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith({ live: true });
    expect(refreshUser).toHaveBeenCalledTimes(1);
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
      lifecycleStatus: 'ACTIVE_CANCELLED',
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
    expect(screenText).toContain('Ends on');
    expect(screenText).not.toContain('Cancels on');
  });

  it('shows an explicit Apple cancellation notice on the account panel when access continues until period end', async () => {
    const activeAppleStatus = {
      hasSubscription: true,
      provider: 'apple' as const,
      status: 'active',
      lifecycleStatus: 'ACTIVE_CANCELLED',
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
    expect(panelText).toContain('Cancels soon');
    expect(panelText).toContain('Ends on');
    expect(panelText).not.toContain('Cancels on');
  });

  it('shows a separate cancellation row on the account panel when cancel date differs from access-until date', async () => {
    const activeAppleStatus = {
      hasSubscription: true,
      provider: 'apple' as const,
      status: 'active',
      lifecycleStatus: 'ACTIVE_CANCELLED',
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

  it('shows Apple billing retry state with management instead of purchase buttons on the subscription screen', async () => {
    const manageSubscription = jest.fn().mockResolvedValue(undefined);
    const billingRetryStatus = {
      hasSubscription: false,
      access: false,
      provider: 'apple' as const,
      status: 'billing_retry',
      lifecycleStatus: 'BILLING_RETRY',
      tier: 'pro' as const,
      management: {
        provider: 'apple',
        canManage: true,
        label: 'Manage on Apple',
      },
      isActive: false,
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
        jest.fn().mockResolvedValue('error'),
        null as unknown as string,
        manageSubscription,
        jest.fn(),
        jest.fn(),
        billingRetryStatus
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<SubscriptionScreen />);
    });

    const screenText = renderText(tree!.root);
    expect(screenText).toContain('Renewal needs attention');
    expect(screenText).toContain('Payment issue');
    expect(() => findTouchableByText(tree!.root, 'Manage on Apple')).not.toThrow();
    expect(() => findTouchableByText(tree!.root, 'Purchase Basic')).toThrow();
  });

  it('shows a scheduled Apple downgrade banner while keeping the current plan active in the account panel', async () => {
    const scheduledChangeStatus = {
      hasSubscription: true,
      access: true,
      provider: 'apple' as const,
      status: 'active',
      lifecycleStatus: 'ACTIVE_RENEWING',
      tier: 'pro' as const,
      currentPeriodEnd: 1_800_000_000,
      renewsAt: 1_800_000_000,
      pendingChange: {
        type: 'downgrade',
        effectiveAt: 1_800_000_000,
        effectiveNow: false,
        fromTier: 'pro',
        toTier: 'basic',
      },
      management: {
        provider: 'apple',
        canManage: true,
        label: 'Manage on Apple',
      },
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
        scheduledChangeStatus
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />
      );
    });

    const panelText = renderText(tree!.root);
    expect(panelText).toContain('Scheduled plan change');
    expect(panelText).toContain('Apple will switch you to Basic');
    expect(panelText).toContain('Current Apple Plan');
  });

  it('shows ended Apple subscriptions with resubscribe options on the subscription screen', async () => {
    const expiredAppleStatus = {
      hasSubscription: false,
      access: false,
      provider: 'apple' as const,
      status: 'expired',
      lifecycleStatus: 'EXPIRED',
      tier: 'basic' as const,
      endedAt: 1_800_000_000,
      management: {
        provider: 'apple',
        canManage: false,
        label: 'Manage on Apple',
      },
      isActive: false,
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
        jest.fn().mockResolvedValue('error'),
        null as unknown as string,
        jest.fn(),
        jest.fn(),
        jest.fn(),
        expiredAppleStatus
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<SubscriptionScreen />);
    });

    const screenText = renderText(tree!.root);
    expect(screenText).toContain('Subscription expired');
    expect(screenText).toContain('Ended');
    expect(() => findTouchableByText(tree!.root, 'Purchase Basic')).not.toThrow();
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

  it('resets the open chat once "Delete all chats" succeeds, and only then', async () => {
    mockUseAccount.mockReturnValue({
      account: { address: '0xabc', signMessage: jest.fn() },
      canSignAuthenticatedRequests: true,
      isAuthenticated: true,
      logout: jest.fn(),
      refreshUser: jest.fn(),
      user: null,
      userHash: 'a'.repeat(64),
      walletAddressDisplayString: '0xabc...1234',
    });
    mockUseSubscriptionContext.mockReturnValue(createSubscriptionContext());
    const order: string[] = [];
    const deleteAllChats = jest.fn(async () => void order.push('delete'));
    mockUseChatHistoryContext.mockReturnValue({ chatHistory: [], deleteAllChats });
    const onBefore = jest.fn(async () => void order.push('before'));
    const onAfter = jest.fn(() => void order.push('after'));

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} onBeforeDeleteAllChats={onBefore} onAfterDeleteAllChats={onAfter} />
      );
    });
    const confirmDeleteAll = async () => {
      await act(async () => {
        findTouchableByText(tree!.root, 'Delete all chats').props.onPress();
      });
      const [, , buttons] = alertSpy.mock.calls.find(([title]) => title === 'Delete all chats')!;
      alertSpy.mockClear();
      await act(async () => {
        (buttons as { text: string; onPress?: () => void }[]).find((button) => button.text === 'Delete all')!.onPress!();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
    };

    await confirmDeleteAll();
    expect(order).toEqual(['before', 'delete', 'after']);
    expect(deleteAllChats).toHaveBeenCalledWith('a'.repeat(64));

    // A failed delete leaves the open chat alone.
    order.length = 0;
    deleteAllChats.mockImplementationOnce(async () => {
      throw new Error('Storage is unavailable.');
    });
    await confirmDeleteAll();
    expect(order).toEqual(['before']);
    expect(onAfter).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith('Delete failed', 'Storage is unavailable.');
  });
  describe('leaving the account', () => {
    const press = async (subscription: Record<string, unknown> | null, label: string) => {
      const logout = jest.fn(async () => {});
      mockUseAccount.mockReturnValue({
        account: { address: '0xabc', signMessage: jest.fn() },
        canSignAuthenticatedRequests: true,
        isAuthenticated: true,
        logout,
        refreshUser: jest.fn(),
        user: null,
        userHash: 'a'.repeat(64),
      });
      mockUseChatHistoryContext.mockReturnValue({ chatHistory: [{ id: 'chat-1' }], deleteAllChats: jest.fn() });
      mockUseSubscriptionContext.mockReturnValue(createSubscriptionContext(undefined, null, undefined, undefined, undefined, subscription));
      let tree: renderer.ReactTestRenderer;
      await act(async () => {
        tree = renderer.create(<AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />);
      });
      await act(async () => {
        await findTouchableByText(tree!.root, label).props.onPress();
      });
      const [, body, buttons] = alertSpy.mock.lastCall as [string, string, { text: string; onPress?: () => void }[]];
      return { logout, body, confirm: () => act(async () => { buttons.at(-1)!.onPress!(); for (let i = 0; i < 20; i += 1) await Promise.resolve(); }) };
    };

    it('says before a sign-out which key would be lost', async () => {
      mockSignOutWarning.mockResolvedValue('This phone holds the account key that opens your chats.');
      const { body, confirm, logout } = await press(null, 'Sign Out');
      expect(mockSignOutWarning).toHaveBeenCalledWith('a'.repeat(64), true);
      expect(body).toBe('This phone holds the account key that opens your chats.');
      expect(logout).not.toHaveBeenCalled();
      await confirm();
      expect(logout).toHaveBeenCalledTimes(1);
    });

    it('does not promise to cancel a subscription, and names one that is still billed after a deletion', async () => {
      const stripe = { hasSubscription: true, provider: 'stripe', tier: 'pro', status: 'active' };
      const { body, confirm, logout } = await press(stripe, 'Delete my account');
      expect(body).toMatch(/Your Stripe subscription is not cancelled by this and stays billed\. Cancel it first/);
      mockDeleteUserAccount.mockResolvedValue({
        success: true, message: '', deleted: { chats: 2, chatHistory: true, subscription: false, user: true },
        remaining: { subscription: { provider: 'stripe', status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: 1 } },
      });
      await confirm();
      expect(mockForgetDeletedAccount).toHaveBeenCalledWith('a'.repeat(64));
      expect(logout).toHaveBeenCalledTimes(1);
      expect(alertSpy).toHaveBeenLastCalledWith('Account Deleted', expect.stringMatching(/Chat history: Deleted[^]*Stripe subscription was not cancelled and is still billed/), expect.anything(), expect.anything());

      const ending = await press({ ...stripe, cancelAtPeriodEnd: true }, 'Delete my account');
      expect(ending.body).not.toMatch(/stays billed/);
      expect((await press(null, 'Delete my account')).body).not.toMatch(/subscription/i);
    });
  });

  it('masks the offline backup key when the app goes inactive, never makes it selectable, and clears a copy', async () => {
    jest.useFakeTimers();
    (Clipboard.setStringAsync as jest.Mock).mockResolvedValue(true);
    const listeners: ((state: string) => void)[] = [];
    const appState = jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, listener: (state: string) => void) => {
      if (type === 'change') listeners.push(listener);
      return { remove: jest.fn() };
    }) as typeof AppState.addEventListener);
    try {
      mockUseAccount.mockReturnValue({
        account: { address: '0xabc', signMessage: jest.fn() },
        canSignAuthenticatedRequests: true,
        isAuthenticated: true,
        logout: jest.fn(),
        refreshUser: jest.fn(),
        user: null,
        userHash: 'a'.repeat(64),
        walletAddressDisplayString: '0xabc...1234',
      });
      mockUseSubscriptionContext.mockReturnValue(createSubscriptionContext());
      const KEY = 'ab12'.repeat(16);
      mockUseChatHistoryContext.mockReturnValue({
        chatHistory: [],
        deleteAllChats: jest.fn(),
        createRecoveryBackup: jest.fn(async () => ({ token: 'backup-token', recoveryKey: KEY })),
      });
      let tree: renderer.ReactTestRenderer;
      await act(async () => {
        tree = renderer.create(<AccountPanel onClose={jest.fn()} onRequireAuth={jest.fn()} />);
      });
      await act(async () => {
        findTouchableByText(tree!.root, 'Create offline recovery backup').props.onPress();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
      const keyText = () => tree!.root.findAllByType(Text).find((node) => renderText(node) === KEY);
      expect(keyText()).toBeDefined();
      expect(keyText()!.props.selectable).toBeFalsy();

      // The app switcher snapshot is taken while inactive: the key is masked until shown again.
      await act(async () => listeners.forEach((listener) => listener('inactive')));
      expect(keyText()).toBeUndefined();
      await act(async () => findTouchableByText(tree!.root, 'Show recovery key').props.onPress());
      expect(keyText()).toBeDefined();

      // An explicit copy is cleared after a minute.
      await act(async () => {
        findTouchableByText(tree!.root, 'Copy recovery key').props.onPress();
        for (let i = 0; i < 5; i++) await Promise.resolve();
      });
      expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(KEY);
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('');
    } finally {
      appState.mockRestore();
      jest.useRealTimers();
    }
  });
});
