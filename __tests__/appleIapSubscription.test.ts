import React from 'react';
import renderer, { act } from 'react-test-renderer';

let purchaseUpdatedCallback: ((purchase: any) => Promise<void>) | null = null;
let purchaseErrorCallback: ((error: any) => void) | null = null;

jest.mock('react-native-iap', () => ({
  deepLinkToSubscriptions: jest.fn(),
  endConnection: jest.fn(),
  fetchProducts: jest.fn(),
  finishTransaction: jest.fn(),
  getAvailablePurchases: jest.fn(),
  getTransactionJwsIOS: jest.fn(),
  initConnection: jest.fn(),
  isUserCancelledError: jest.fn(),
  purchaseErrorListener: jest.fn((callback) => {
    purchaseErrorCallback = callback;
    return { remove: jest.fn() };
  }),
  purchaseUpdatedListener: jest.fn((callback) => {
    purchaseUpdatedCallback = callback;
    return { remove: jest.fn() };
  }),
  requestPurchase: jest.fn(),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
  },
}));

jest.mock('expo-linking', () => ({
  createURL: jest.fn(),
}));

jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(),
}));

jest.mock('@/subscriptions/api', () => {
  const actual = jest.requireActual('@/subscriptions/api');
  return {
    ...actual,
    createStripePortalSession: jest.fn(),
    fetchSubscriptionStatus: jest.fn(),
    verifyApplePurchase: jest.fn(),
  };
});

import {
  endConnection,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  getTransactionJwsIOS,
  initConnection,
  requestPurchase,
} from 'react-native-iap';
import {
  BillingApiError,
  fetchSubscriptionStatus,
  verifyApplePurchase,
} from '@/subscriptions/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getApprovedAppleProductIds,
  getApplePurchaseProductId,
  useAppleIapSubscription,
} from '@/hooks/useAppleIapSubscription';
import type { UseSubscriptionReturn } from '@/hooks/useStripeSubscription';

const mockInitConnection = initConnection as jest.MockedFunction<typeof initConnection>;
const mockEndConnection = endConnection as jest.MockedFunction<typeof endConnection>;
const mockFetchProducts = fetchProducts as jest.MockedFunction<typeof fetchProducts>;
const mockFinishTransaction = finishTransaction as jest.MockedFunction<typeof finishTransaction>;
const mockGetAvailablePurchases =
  getAvailablePurchases as jest.MockedFunction<typeof getAvailablePurchases>;
const mockGetTransactionJwsIOS =
  getTransactionJwsIOS as jest.MockedFunction<typeof getTransactionJwsIOS>;
const mockRequestPurchase = requestPurchase as jest.MockedFunction<typeof requestPurchase>;
const mockFetchSubscriptionStatus =
  fetchSubscriptionStatus as jest.MockedFunction<typeof fetchSubscriptionStatus>;
const mockVerifyApplePurchase =
  verifyApplePurchase as jest.MockedFunction<typeof verifyApplePurchase>;
const mockAsyncStorage = AsyncStorage as {
  getItem: jest.Mock;
  setItem: jest.Mock;
};

const baseEntitlement = {
  has_subscription: false,
  updated_at: 1,
  appleIapContext: {
    appAccountToken: 'token-123',
    productIds: ['pryv.basic'],
  },
};

const storeProduct = {
  currency: 'USD',
  description: 'Basic plan',
  displayNameIOS: 'Pryv Basic',
  displayPrice: '$13.99',
  id: 'pryv.basic',
  platform: 'ios',
  price: 13.99,
  subscriptionPeriodNumberIOS: '1',
  subscriptionPeriodUnitIOS: 'month',
  title: 'Pryv Basic',
  type: 'subs',
};

const purchase = {
  transactionId: 'tx-123',
  productId: 'pryv.basic',
};

const flushEffects = async () => {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

let latestHookState: UseSubscriptionReturn | null = null;
let signMessageMock: jest.Mock;

function HookHarness() {
  latestHookState = useAppleIapSubscription({
    userId: 'user-hash',
    walletAddress: '0x0000000000000000000000000000000000000002',
    signMessage: signMessageMock,
  });
  return null;
}

describe('apple IAP subscription helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL = 'https://api.pryv.ai';
    latestHookState = null;
    signMessageMock = jest.fn().mockResolvedValue('signature');
    purchaseUpdatedCallback = null;
    purchaseErrorCallback = null;

    mockAsyncStorage.getItem.mockResolvedValue(null);
    mockAsyncStorage.setItem.mockResolvedValue(undefined);
    mockInitConnection.mockResolvedValue(undefined as never);
    mockEndConnection.mockResolvedValue(undefined as never);
    mockGetAvailablePurchases.mockResolvedValue([] as never);
    mockFetchSubscriptionStatus.mockResolvedValue(baseEntitlement as never);
    mockFetchProducts.mockResolvedValue([storeProduct] as never);
    mockGetTransactionJwsIOS.mockResolvedValue('a.b.c' as never);
    mockFinishTransaction.mockResolvedValue(undefined as never);
    mockRequestPurchase.mockResolvedValue(undefined as never);
    mockVerifyApplePurchase.mockResolvedValue({
      ...baseEntitlement,
      has_subscription: true,
      provider: 'apple',
      status: 'active',
      tier: 'basic',
      updated_at: 2,
    } as never);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('prefers backend-approved Apple product IDs and falls back to static SKUs when the backend omits them', () => {
    expect(
      getApprovedAppleProductIds({
        has_subscription: false,
        appleIapContext: {
          productIds: ['pryv.basic', 'pryv.pro'],
        },
      })
    ).toEqual(['pryv.basic', 'pryv.pro']);

    expect(
      getApprovedAppleProductIds({
        has_subscription: false,
      })
    ).toEqual(['pryv.basic', 'pryv.pro']);
  });

  it('selects the exact loaded StoreKit product ID for purchase', () => {
    expect(
      getApplePurchaseProductId({
        approvedProductIds: ['pryv.basic', 'pryv.pro'],
        productCatalog: [
          {
            tier: 'basic',
            productId: 'pryv.basic',
            title: 'Basic',
            subtitle: 'Basic plan',
            price: 13.99,
            currency: 'USD',
            formattedPrice: '$13.99',
            durationLabel: '1 Month',
            features: [],
          },
          {
            tier: 'pro',
            productId: 'pryv.pro',
            title: 'Pro',
            subtitle: 'Pro plan',
            price: 29.99,
            currency: 'USD',
            formattedPrice: '$29.99',
            durationLabel: '1 Month',
            features: [],
          },
        ],
        tier: 'pro',
      })
    ).toBe('pryv.pro');
  });

  it('blocks purchase when the selected plan is missing or not backend-approved', () => {
    expect(
      getApplePurchaseProductId({
        approvedProductIds: ['pryv.basic'],
        productCatalog: [
          {
            tier: 'pro',
            productId: 'pryv.pro',
            title: 'Pro',
            subtitle: 'Pro plan',
            price: 29.99,
            currency: 'USD',
            formattedPrice: '$29.99',
            durationLabel: '1 Month',
            features: [],
          },
        ],
        tier: 'pro',
      })
    ).toBeNull();

    expect(
      getApplePurchaseProductId({
        approvedProductIds: ['pryv.basic', 'pryv.pro'],
        productCatalog: [],
        tier: 'basic',
      })
    ).toBeNull();
  });

  it('loads StoreKit products from fallback SKUs when subscription bootstrap fails', async () => {
    mockFetchSubscriptionStatus.mockRejectedValueOnce(new Error('status timeout'));

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(mockFetchProducts).toHaveBeenCalledWith({
      skus: ['pryv.basic', 'pryv.pro'],
      type: 'subs',
    });
    expect(latestHookState?.productCatalog).toEqual([
      expect.objectContaining({
        productId: 'pryv.basic',
      }),
    ]);

    act(() => {
      tree!.unmount();
    });
  });

  it('blocks Apple checkout until a backend-issued appAccountToken is available', async () => {
    mockFetchSubscriptionStatus.mockRejectedValue(new Error('status timeout'));

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let result: 'cancelled' | 'error' | 'success' = 'success';
    await act(async () => {
      result = await latestHookState!.subscribe({ tier: 'basic' });
    });

    expect(result).toBe('error');
    expect(mockRequestPurchase).not.toHaveBeenCalled();
    expect(latestHookState?.error).toBe(
      'Apple billing is still syncing. Pull to refresh and try again in a moment.'
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('blocks Apple purchase when the billing backend target is missing', async () => {
    process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL = '';

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    await expect(latestHookState!.subscribe({ tier: 'basic' })).rejects.toThrow(
      'Apple billing is not configured in this build. Subscription sync must use https://api.pryv.ai.'
    );

    expect(mockRequestPurchase).not.toHaveBeenCalled();
    expect(latestHookState?.error).toBe(
      'Apple billing is not configured in this build. Subscription sync must use https://api.pryv.ai.'
    );
    expect(latestHookState?.diagnostics?.summary.subscriptionApiBase).toBeNull();
    expect(latestHookState?.diagnostics?.summary.subscriptionApiTarget).toBe('(missing)');
    expect(latestHookState?.diagnostics?.summary.isLoopbackBackend).toBe(false);

    act(() => {
      tree!.unmount();
    });
  });

  it('blocks Apple restore when the billing backend target is loopback/local', async () => {
    process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL = 'http://127.0.0.1:5002';

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    await expect(latestHookState!.restorePurchases!()).rejects.toThrow(
      'Apple IAP sync must use https://api.pryv.ai. This build is pointing to a local backend.'
    );

    expect(mockGetAvailablePurchases).not.toHaveBeenCalled();
    expect(latestHookState?.error).toBe(
      'Apple IAP sync must use https://api.pryv.ai. This build is pointing to a local backend.'
    );
    expect(latestHookState?.diagnostics?.summary.subscriptionApiBase).toBe(
      'http://127.0.0.1:5002'
    );
    expect(latestHookState?.diagnostics?.summary.subscriptionApiTarget).toBe(
      '127.0.0.1'
    );
    expect(latestHookState?.diagnostics?.summary.isLoopbackBackend).toBe(true);

    act(() => {
      tree!.unmount();
    });
  });

  it('retries StoreKit init once before surfacing an App Store error', async () => {
    mockInitConnection
      .mockRejectedValueOnce(new Error('first init failed') as never)
      .mockResolvedValueOnce(undefined as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(mockInitConnection).toHaveBeenCalledTimes(2);
    expect(latestHookState?.error).toBeNull();
    expect(latestHookState?.diagnostics?.summary.storeKitConnection).toBe(
      'connected'
    );
    expect(latestHookState?.productCatalog).toEqual([
      expect.objectContaining({
        productId: 'pryv.basic',
      }),
    ]);

    act(() => {
      tree!.unmount();
    });
  });

  it('times out only while waiting for the StoreKit purchase update', async () => {
    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let subscribePromise!: Promise<'cancelled' | 'error' | 'success'>;
    await act(async () => {
      subscribePromise = latestHookState!.subscribe({ tier: 'basic' });
      await Promise.resolve();
    });

    await act(async () => {
      jest.advanceTimersByTime(60000);
      await Promise.resolve();
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('error');
    expect(latestHookState?.error).toBe('Purchase timed out. Please try again.');
    expect(latestHookState?.diagnostics?.summary.purchasePhase).toBe('idle');
    expect(
      latestHookState?.diagnostics?.events.some((event) =>
        event.message.includes('Purchase timed out waiting for a StoreKit purchase update')
      )
    ).toBe(true);

    act(() => {
      tree!.unmount();
    });
  });

  it('does not time out after StoreKit responds while backend verification is still running', async () => {
    let resolveVerify!: (value: unknown) => void;
    const verifyDeferred = new Promise((resolve) => {
      resolveVerify = resolve;
    });
    mockVerifyApplePurchase.mockReturnValueOnce(verifyDeferred as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let subscribePromise!: Promise<'cancelled' | 'error' | 'success'>;
    await act(async () => {
      subscribePromise = latestHookState!.subscribe({ tier: 'basic' });
      await Promise.resolve();
    });

    let verificationPromise!: Promise<void>;
    await act(async () => {
      verificationPromise = purchaseUpdatedCallback!(purchase as any);
      await Promise.resolve();
    });

    let settled = false;
    void subscribePromise.then(() => {
      settled = true;
    });

    await act(async () => {
      jest.advanceTimersByTime(60000);
      await Promise.resolve();
    });

    expect(settled).toBe(false);
    expect(latestHookState?.error).toBeNull();

    await act(async () => {
      resolveVerify({
        ...baseEntitlement,
        has_subscription: true,
        provider: 'apple',
        status: 'active',
        tier: 'basic',
        updated_at: 2,
      });
      await verificationPromise;
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('success');
    expect(latestHookState?.error).toBeNull();
    expect(mockFinishTransaction).toHaveBeenCalledWith({
      purchase,
      isConsumable: false,
    });

    act(() => {
      tree!.unmount();
    });
  });

  it('surfaces retryable Apple verify errors and settles the pending purchase without falling into the timeout path', async () => {
    mockVerifyApplePurchase.mockRejectedValueOnce(
      new BillingApiError(
        'Apple server verification is temporarily unavailable. Please try again shortly.',
        503,
        {
          error:
            'Apple server verification is temporarily unavailable. Please try again shortly.',
          code: 'APPLE_VERIFICATION_RETRYABLE',
          retryable: true,
          verificationStatus: 'retryable_verification_failure',
          environment: 'Sandbox',
        }
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let subscribePromise!: Promise<'cancelled' | 'error' | 'success'>;
    await act(async () => {
      subscribePromise = latestHookState!.subscribe({ tier: 'basic' });
      await Promise.resolve();
    });

    let verificationPromise!: Promise<void>;
    await act(async () => {
      verificationPromise = purchaseUpdatedCallback!(purchase as any);
      await verificationPromise;
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('error');
    expect(latestHookState?.error).toBe(
      'Apple server verification is temporarily unavailable. Your purchase has not synced yet. Pull to refresh or use Restore Purchases in a moment.'
    );

    await act(async () => {
      jest.advanceTimersByTime(60000);
      await Promise.resolve();
    });

    expect(latestHookState?.error).toBe(
      'Apple server verification is temporarily unavailable. Your purchase has not synced yet. Pull to refresh or use Restore Purchases in a moment.'
    );

    act(() => {
      tree!.unmount();
    });
  });
});
