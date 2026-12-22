import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';

let mockPurchaseUpdatedCallback: ((purchase: any) => Promise<void>) | null = null;
let mockPurchaseErrorCallback: ((error: any) => void) | null = null;
let mockIapConnectionReady = false;
let mockPurchaseUpdatedListenerRegistrationStates: boolean[] = [];
let mockPurchaseErrorListenerRegistrationStates: boolean[] = [];

jest.mock('react-native-iap', () => ({
  currentEntitlementIOS: jest.fn(),
  deepLinkToSubscriptions: jest.fn(),
  endConnection: jest.fn(),
  fetchProducts: jest.fn(),
  finishTransaction: jest.fn(),
  getAvailablePurchases: jest.fn(),
  getTransactionJwsIOS: jest.fn(),
  initConnection: jest.fn(),
  isUserCancelledError: jest.fn(),
  latestTransactionIOS: jest.fn(),
  purchaseErrorListener: jest.fn((callback) => {
    mockPurchaseErrorListenerRegistrationStates.push(mockIapConnectionReady);
    if (mockIapConnectionReady) {
      mockPurchaseErrorCallback = callback;
    }
    return {
      remove: jest.fn(() => {
        if (mockPurchaseErrorCallback === callback) {
          mockPurchaseErrorCallback = null;
        }
      }),
    };
  }),
  purchaseUpdatedListener: jest.fn((callback) => {
    mockPurchaseUpdatedListenerRegistrationStates.push(mockIapConnectionReady);
    if (mockIapConnectionReady) {
      mockPurchaseUpdatedCallback = callback;
    }
    return {
      remove: jest.fn(() => {
        if (mockPurchaseUpdatedCallback === callback) {
          mockPurchaseUpdatedCallback = null;
        }
      }),
    };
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
  openBrowserAsync: jest.fn(),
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
  currentEntitlementIOS,
  deepLinkToSubscriptions,
  endConnection,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  getTransactionJwsIOS,
  initConnection,
  latestTransactionIOS,
  requestPurchase,
} from 'react-native-iap';
import {
  BillingApiError,
  createStripePortalSession,
  fetchSubscriptionStatus,
  verifyApplePurchase,
} from '@/subscriptions/api';
import * as WebBrowser from 'expo-web-browser';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getApprovedAppleProductIds,
  getApplePurchaseProductId,
  resolveApplePurchaseVerificationEnvironment,
  sortApplePurchaseReplayCandidates,
  useAppleIapSubscription,
} from '@/hooks/useAppleIapSubscription';
import { STRIPE_PORTAL_RETURN_URL } from '@/subscriptions/constants';
import type { UseSubscriptionReturn } from '@/hooks/useStripeSubscription';

const mockInitConnection = initConnection as jest.MockedFunction<typeof initConnection>;
const mockEndConnection = endConnection as jest.MockedFunction<typeof endConnection>;
const mockFetchProducts = fetchProducts as jest.MockedFunction<typeof fetchProducts>;
const mockFinishTransaction = finishTransaction as jest.MockedFunction<typeof finishTransaction>;
const mockGetAvailablePurchases =
  getAvailablePurchases as jest.MockedFunction<typeof getAvailablePurchases>;
const mockGetTransactionJwsIOS =
  getTransactionJwsIOS as jest.MockedFunction<typeof getTransactionJwsIOS>;
const mockCurrentEntitlementIOS =
  currentEntitlementIOS as jest.MockedFunction<typeof currentEntitlementIOS>;
const mockLatestTransactionIOS =
  latestTransactionIOS as jest.MockedFunction<typeof latestTransactionIOS>;
const mockRequestPurchase = requestPurchase as jest.MockedFunction<typeof requestPurchase>;
const mockDeepLinkToSubscriptions =
  deepLinkToSubscriptions as jest.MockedFunction<typeof deepLinkToSubscriptions>;
const mockFetchSubscriptionStatus =
  fetchSubscriptionStatus as jest.MockedFunction<typeof fetchSubscriptionStatus>;
const mockVerifyApplePurchase =
  verifyApplePurchase as jest.MockedFunction<typeof verifyApplePurchase>;
const mockCreateStripePortalSession =
  createStripePortalSession as jest.MockedFunction<typeof createStripePortalSession>;
const mockOpenBrowserAsync =
  WebBrowser.openBrowserAsync as jest.MockedFunction<typeof WebBrowser.openBrowserAsync>;
const mockAsyncStorage = AsyncStorage as unknown as {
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
let appStateChangeListener: ((state: string) => void) | null = null;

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
    process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL = 'https://api.example.com';
    delete process.env.EXPO_PUBLIC_APPLE_IAP_ALLOW_LOCAL_BACKEND;
    delete process.env.EXPO_PUBLIC_APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW;
    latestHookState = null;
    signMessageMock = jest.fn().mockResolvedValue('signature');
    mockIapConnectionReady = false;
    mockPurchaseUpdatedCallback = null;
    mockPurchaseErrorCallback = null;
    mockPurchaseUpdatedListenerRegistrationStates = [];
    mockPurchaseErrorListenerRegistrationStates = [];
    appStateChangeListener = null;

    jest.spyOn(AppState, 'addEventListener').mockImplementation(
      ((type: string, listener: (state: string) => void) => {
        if (type === 'change') {
          appStateChangeListener = listener;
        }
        return { remove: jest.fn() };
      }) as typeof AppState.addEventListener
    );

    mockAsyncStorage.getItem.mockResolvedValue(null);
    mockAsyncStorage.setItem.mockResolvedValue(undefined);
    mockInitConnection.mockImplementation(async () => {
      mockIapConnectionReady = true;
      return undefined as never;
    });
    mockEndConnection.mockImplementation(async () => {
      mockIapConnectionReady = false;
      mockPurchaseUpdatedCallback = null;
      mockPurchaseErrorCallback = null;
      return undefined as never;
    });
    mockGetAvailablePurchases.mockResolvedValue([] as never);
    mockCurrentEntitlementIOS.mockResolvedValue(null as never);
    mockLatestTransactionIOS.mockResolvedValue(null as never);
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
    mockCreateStripePortalSession.mockResolvedValue(
      'https://api.example.com/session/test' as never
    );
    mockOpenBrowserAsync.mockResolvedValue({ type: 'dismiss' } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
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

  it('prefers active StoreKit replay candidates over newer expired transactions', () => {
    const nowMs = 1_800_000_000_000;

    expect(
      sortApplePurchaseReplayCandidates(
        [
          {
            productId: 'pryv.pro',
            transactionDate: nowMs + 50_000,
            expirationDateIOS: nowMs - 1_000,
          },
          {
            productId: 'pryv.basic',
            transactionDate: nowMs - 100_000,
            expirationDateIOS: nowMs + 2_000_000,
          },
        ] as any[],
        nowMs
      ).map((candidate) => candidate.productId)
    ).toEqual(['pryv.basic', 'pryv.pro']);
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
      'Apple billing is not configured in this build. Subscription sync must use https://dev.pryv.ai for Sandbox or https://api.pryv.ai for Production.'
    );

    expect(mockRequestPurchase).not.toHaveBeenCalled();
    expect(latestHookState?.error).toBe(
      'Apple billing is not configured in this build. Subscription sync must use https://dev.pryv.ai for Sandbox or https://api.pryv.ai for Production.'
    );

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
      'Apple IAP sync must use a public Pryv billing backend. Use https://dev.pryv.ai for Sandbox or https://api.pryv.ai for Production.'
    );

    expect(mockGetAvailablePurchases).not.toHaveBeenCalled();
    expect(latestHookState?.error).toBe(
      'Apple IAP sync must use a public Pryv billing backend. Use https://dev.pryv.ai for Sandbox or https://api.pryv.ai for Production.'
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('allows Apple restore against a local backend when explicitly enabled', async () => {
    process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL = 'http://127.0.0.1:5002';
    process.env.EXPO_PUBLIC_APPLE_IAP_ALLOW_LOCAL_BACKEND = 'true';

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    await expect(latestHookState!.restorePurchases!()).resolves.toBeUndefined();

    expect(mockGetAvailablePurchases).toHaveBeenCalled();
    expect(latestHookState?.error).toBeNull();

    act(() => {
      tree!.unmount();
    });
  });

  it('registers StoreKit purchase listeners only after initConnection succeeds', async () => {
    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(mockPurchaseUpdatedListenerRegistrationStates).toEqual([true]);
    expect(mockPurchaseErrorListenerRegistrationStates).toEqual([true]);
    expect(mockPurchaseUpdatedCallback).not.toBeNull();
    expect(mockPurchaseErrorCallback).not.toBeNull();

    act(() => {
      tree!.unmount();
    });
  });

  it('retries StoreKit init once before surfacing an App Store error', async () => {
    mockInitConnection
      .mockImplementationOnce(async () => {
        mockIapConnectionReady = false;
        throw new Error('first init failed');
      })
      .mockImplementationOnce(async () => {
        mockIapConnectionReady = true;
        return undefined as never;
      });

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(mockInitConnection).toHaveBeenCalledTimes(2);
    expect(latestHookState?.error).toBeNull();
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
    expect(latestHookState?.error).toBe(
      'We did not receive a purchase update from the App Store. Please try again.'
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('restores and verifies an owned Apple subscription when StoreKit reports item already owned', async () => {
    mockRequestPurchase.mockRejectedValueOnce({
      code: 'E_ALREADY_OWNED',
      message: 'Item already owned',
    } as never);
    mockGetAvailablePurchases.mockResolvedValueOnce([
      {
        ...purchase,
        transactionDate: 3,
      },
    ] as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let result: 'cancelled' | 'error' | 'success' = 'error';
    await act(async () => {
      result = await latestHookState!.subscribe({ tier: 'basic' });
    });

    expect(result).toBe('success');
    expect(mockGetAvailablePurchases).toHaveBeenCalledTimes(1);
    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
        signedTransaction: 'a.b.c',
      })
    );
    expect(mockFinishTransaction).toHaveBeenCalledWith({
      purchase: expect.objectContaining({
        productId: 'pryv.basic',
      }),
      isConsumable: false,
    });
    expect(latestHookState?.error).toBeNull();

    act(() => {
      tree!.unmount();
    });
  });

  it('restores and verifies an Apple subscription when StoreKit returns an empty purchase result', async () => {
    mockRequestPurchase.mockResolvedValueOnce([] as never);
    mockGetAvailablePurchases.mockResolvedValueOnce([
      {
        ...purchase,
        transactionDate: 3,
      },
    ] as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let result: 'cancelled' | 'error' | 'success' = 'error';
    await act(async () => {
      result = await latestHookState!.subscribe({ tier: 'basic' });
    });

    expect(result).toBe('success');
    expect(mockGetAvailablePurchases).toHaveBeenCalledTimes(1);
    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
        signedTransaction: 'a.b.c',
      })
    );
    expect(mockFinishTransaction).toHaveBeenCalledWith({
      purchase: expect.objectContaining({
        productId: 'pryv.basic',
      }),
      isConsumable: false,
    });
    expect(latestHookState?.error).toBeNull();

    act(() => {
      tree!.unmount();
    });
  });

  it('restores and verifies the current StoreKit entitlement before historical purchases', async () => {
    mockRequestPurchase.mockRejectedValueOnce({
      code: 'E_ALREADY_OWNED',
      message: 'Item already owned',
    } as never);
    mockCurrentEntitlementIOS.mockResolvedValueOnce({
      ...purchase,
      purchaseToken: 'current.header.payload',
      transactionDate: 5,
    } as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let result: 'cancelled' | 'error' | 'success' = 'error';
    await act(async () => {
      result = await latestHookState!.subscribe({ tier: 'basic' });
    });

    expect(result).toBe('success');
    expect(mockCurrentEntitlementIOS).toHaveBeenCalledWith('pryv.basic');
    expect(mockGetAvailablePurchases).not.toHaveBeenCalled();
    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
        signedTransaction: 'current.header.payload',
      })
    );
    expect(latestHookState?.error).toBeNull();

    act(() => {
      tree!.unmount();
    });
  });

  it('restores and verifies an owned Apple subscription when the purchase listener reports item already owned', async () => {
    mockRequestPurchase.mockImplementationOnce(async () => {
      mockPurchaseErrorCallback?.({
        code: 'E_ALREADY_OWNED',
        message: 'Item already owned',
      });
      return undefined as never;
    });
    mockGetAvailablePurchases.mockResolvedValueOnce([
      {
        ...purchase,
        transactionDate: 3,
      },
    ] as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let result: 'cancelled' | 'error' | 'success' = 'error';
    await act(async () => {
      result = await latestHookState!.subscribe({ tier: 'basic' });
    });

    expect(result).toBe('success');
    expect(mockGetAvailablePurchases).toHaveBeenCalledTimes(1);
    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
        signedTransaction: 'a.b.c',
      })
    );
    expect(mockFinishTransaction).toHaveBeenCalledWith({
      purchase: expect.objectContaining({
        productId: 'pryv.basic',
      }),
      isConsumable: false,
    });
    expect(latestHookState?.error).toBeNull();

    act(() => {
      tree!.unmount();
    });
  });

  it('recovers an already-owned Apple subscription from the live server entitlement when StoreKit has no replayable purchase', async () => {
    mockRequestPurchase.mockRejectedValueOnce({
      code: 'E_ALREADY_OWNED',
      message: 'Item already owned',
    } as never);
    mockGetAvailablePurchases.mockResolvedValue([] as never);
    mockFetchSubscriptionStatus
      .mockResolvedValueOnce(baseEntitlement as never)
      .mockResolvedValueOnce(baseEntitlement as never)
      .mockResolvedValueOnce({
        ...baseEntitlement,
        has_subscription: true,
        provider: 'apple',
        status: 'active',
        tier: 'basic',
        updated_at: 4,
      } as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    let result: 'cancelled' | 'error' | 'success' = 'error';
    await act(async () => {
      result = await latestHookState!.subscribe({ tier: 'basic' });
    });

    expect(result).toBe('success');
    expect(mockGetAvailablePurchases).toHaveBeenCalledTimes(2);
    expect(mockVerifyApplePurchase).not.toHaveBeenCalled();
    expect(mockFetchSubscriptionStatus).toHaveBeenLastCalledWith(
      'user-hash',
      '0x0000000000000000000000000000000000000002',
      signMessageMock,
      { appleEnvironment: 'Sandbox', live: true }
    );
    expect(latestHookState?.error).toBeNull();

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

    expect(mockRequestPurchase).toHaveBeenCalledWith({
      type: 'subs',
      request: {
        apple: {
          sku: 'pryv.basic',
          appAccountToken: 'token-123',
          andDangerouslyFinishTransactionAutomatically: false,
        },
      },
    });

    let verificationPromise!: Promise<void>;
    await act(async () => {
      verificationPromise = mockPurchaseUpdatedCallback!(purchase as any);
      await Promise.resolve();
    });

    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
        signedTransaction: 'a.b.c',
      })
    );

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

  it('verifies the signed StoreKit transaction from the purchase payload before fetching by SKU', async () => {
    const purchaseSignedTransaction = 'purchase.header.payload';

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
      await mockPurchaseUpdatedCallback!({
        ...purchase,
        purchaseToken: purchaseSignedTransaction,
      } as any);
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('success');
    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
        signedTransaction: purchaseSignedTransaction,
      })
    );
    expect(mockGetTransactionJwsIOS).not.toHaveBeenCalled();

    act(() => {
      tree!.unmount();
    });
  });

  it(
    'treats a verified but still-free entitlement as sync pending instead of success',
    async () => {
    mockFetchSubscriptionStatus
      .mockResolvedValueOnce(baseEntitlement as never)
      .mockResolvedValue({
        ...baseEntitlement,
        updated_at: 2,
      } as never);
    mockVerifyApplePurchase.mockResolvedValueOnce({
      ...baseEntitlement,
      updated_at: 2,
    } as never);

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
      verificationPromise = mockPurchaseUpdatedCallback!(purchase as any);
      await Promise.resolve();
    });

      for (const delayMs of [2000, 4000, 8000, 16000]) {
        await act(async () => {
          await jest.advanceTimersByTimeAsync(delayMs);
        });
      }

      await act(async () => {
        await verificationPromise;
        await subscribePromise;
      });

      await expect(subscribePromise).resolves.toBe('error');
      expect(latestHookState?.error).toBe(
        'Apple finished the purchase flow, but Pryv could not confirm it with the server yet. Pull to refresh in a moment.'
      );
      expect(mockFinishTransaction).toHaveBeenCalledWith({
        purchase,
        isConsumable: false,
      });
      expect(latestHookState?.subscription?.hasSubscription).toBe(false);

      act(() => {
        tree!.unmount();
      });
    },
    10000
  );

  it('accepts a paid Apple verify response immediately even when updated_at does not advance', async () => {
    mockFetchSubscriptionStatus.mockResolvedValue({
      ...baseEntitlement,
      updated_at: 2,
    } as never);
    mockVerifyApplePurchase.mockResolvedValueOnce({
      ...baseEntitlement,
      has_subscription: true,
      provider: 'apple',
      status: 'active',
      tier: 'basic',
      updated_at: 2,
    } as never);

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
      await mockPurchaseUpdatedCallback!(purchase as any);
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('success');
    expect(latestHookState?.subscription?.hasSubscription).toBe(true);
    expect(latestHookState?.subscription?.provider).toBe('apple');
    expect(latestHookState?.error).toBeNull();
    expect(mockFinishTransaction).toHaveBeenCalledWith({
      purchase,
      isConsumable: false,
    });

    act(() => {
      tree!.unmount();
    });
  });

  it('reattaches StoreKit purchase listeners after teardown and reconnect', async () => {
    function ToggleHarness({ enabled }: { enabled: boolean }) {
      latestHookState = useAppleIapSubscription({
        userId: 'user-hash',
        walletAddress: '0x0000000000000000000000000000000000000002',
        signMessage: signMessageMock,
        enabled,
      });
      return null;
    }

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(ToggleHarness, { enabled: true }));
    });
    await flushEffects();

    expect(mockPurchaseUpdatedListenerRegistrationStates).toEqual([true]);

    await act(async () => {
      tree!.update(React.createElement(ToggleHarness, { enabled: false }));
      await Promise.resolve();
    });
    await flushEffects();

    expect(mockPurchaseUpdatedCallback).toBeNull();
    expect(mockPurchaseErrorCallback).toBeNull();
    expect(mockEndConnection).toHaveBeenCalledTimes(1);

    await act(async () => {
      tree!.update(React.createElement(ToggleHarness, { enabled: true }));
      await Promise.resolve();
    });
    await flushEffects();

    expect(mockPurchaseUpdatedListenerRegistrationStates).toEqual([true, true]);
    expect(mockPurchaseErrorListenerRegistrationStates).toEqual([true, true]);
    expect(mockPurchaseUpdatedCallback).not.toBeNull();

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
      verificationPromise = mockPurchaseUpdatedCallback!(purchase as any);
      await verificationPromise;
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('error');
    expect(latestHookState?.error).toBe(
      'Apple finished the purchase flow, but Pryv could not confirm it with the server yet. Pull to refresh in a moment.'
    );

    await act(async () => {
      jest.advanceTimersByTime(60000);
      await Promise.resolve();
    });

    expect(latestHookState?.error).toBe(
      'Apple finished the purchase flow, but Pryv could not confirm it with the server yet. Pull to refresh in a moment.'
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('falls back to the configured environment when the StoreKit purchase environment is invalid', async () => {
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
      await mockPurchaseUpdatedCallback!({
        ...purchase,
        environmentIOS: 'Mars',
      } as any);
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('success');
    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
      })
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('surfaces environment mismatch errors from subscription refresh with friendly copy', async () => {
    mockFetchSubscriptionStatus.mockRejectedValueOnce(
      new BillingApiError(
        'Verification failed with status INVALID_CERTIFICATE',
        400,
        {
          error: 'Verification failed with status INVALID_CERTIFICATE',
          code: 'APPLE_VERIFICATION_INVALID',
          retryable: false,
          verificationStatus: 'invalid_certificate',
          requestedEnvironment: 'Production',
          detectedEnvironment: 'Sandbox',
          attemptedEnvironments: ['Production', 'Sandbox'],
          retriedEnvironment: 'Sandbox',
        }
      )
    );

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(latestHookState?.error).toBe(
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build, then refresh again.'
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('runs a live refresh after returning from Apple subscription management', async () => {
    const activeAppleEntitlement = {
      ...baseEntitlement,
      has_subscription: true,
      access: true,
      provider: 'apple',
      status: 'active',
      lifecycle_status: 'ACTIVE_RENEWING',
      tier: 'basic',
      current_period_end: 1_800_000_000,
      expires_at: 1_800_000_000,
      cancel_at_period_end: false,
      will_auto_renew: true,
      will_renew: true,
      updated_at: 2,
    };
    const cancelledAppleEntitlement = {
      ...activeAppleEntitlement,
      lifecycle_status: 'ACTIVE_CANCELLED',
      cancel_at_period_end: true,
      will_auto_renew: false,
      will_renew: false,
      management: {
        provider: 'apple',
        can_manage: true,
        label: 'Manage on Apple',
      },
      ui_state: 'cancelled_ending_soon',
      updated_at: 3,
    };

    mockFetchSubscriptionStatus
      .mockResolvedValueOnce(activeAppleEntitlement as never)
      .mockResolvedValueOnce(cancelledAppleEntitlement as never);
    mockDeepLinkToSubscriptions.mockResolvedValue(undefined as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(appStateChangeListener).not.toBeNull();
    expect(latestHookState?.subscription?.will_auto_renew).toBe(true);

    await act(async () => {
      await latestHookState!.manageSubscription();
    });

    expect(mockDeepLinkToSubscriptions).toHaveBeenCalledTimes(1);

    await act(async () => {
      appStateChangeListener?.('active');
      await Promise.resolve();
    });
    await flushEffects();

    expect(mockFetchSubscriptionStatus).toHaveBeenLastCalledWith(
      'user-hash',
      '0x0000000000000000000000000000000000000002',
      signMessageMock,
      { appleEnvironment: 'Sandbox', live: true }
    );
    expect(latestHookState?.subscription?.cancel_at_period_end).toBe(true);
    expect(latestHookState?.subscription?.will_auto_renew).toBe(false);
    expect(latestHookState?.subscription?.lifecycleStatus).toBe('ACTIVE_CANCELLED');
    expect(latestHookState?.subscription?.ui_state).toBe('cancelled_ending_soon');

    act(() => {
      tree!.unmount();
    });
  });

  it('routes Stripe entitlements through the Stripe portal with an HTTPS return URL', async () => {
    const stripeEntitlement = {
      ...baseEntitlement,
      has_subscription: true,
      access: true,
      provider: 'stripe',
      status: 'active',
      tier: 'basic',
      management: {
        provider: 'stripe',
        can_manage: true,
        label: 'Manage Subscription',
      },
      updated_at: 2,
    };

    mockFetchSubscriptionStatus.mockResolvedValue(stripeEntitlement as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(latestHookState?.subscription?.provider).toBe('stripe');

    await act(async () => {
      await latestHookState!.manageSubscription();
    });

    expect(mockCreateStripePortalSession).toHaveBeenCalledWith({
      userId: 'user-hash',
      walletAddress: '0x0000000000000000000000000000000000000002',
      signMessage: signMessageMock,
      returnUrl: STRIPE_PORTAL_RETURN_URL,
    });
    expect(mockOpenBrowserAsync).toHaveBeenCalledWith(
      'https://api.example.com/session/test',
      { dismissButtonStyle: 'close' }
    );
    expect(mockDeepLinkToSubscriptions).not.toHaveBeenCalled();
    expect(mockFetchSubscriptionStatus).toHaveBeenLastCalledWith(
      'user-hash',
      '0x0000000000000000000000000000000000000002',
      signMessageMock,
      { appleEnvironment: 'Sandbox', live: true }
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('runs a live refresh when cached Stripe entitlement is not active', async () => {
    const cachedStripeEntitlement = {
      ...baseEntitlement,
      provider: 'stripe',
      status: null,
      tier: 'free',
      subscription_id: 'sub_cached',
      updated_at: 2,
    };
    const activeStripeEntitlement = {
      ...baseEntitlement,
      has_subscription: true,
      access: true,
      provider: 'stripe',
      status: 'active',
      tier: 'basic',
      subscription_id: 'sub_cached',
      updated_at: 3,
    };

    mockFetchSubscriptionStatus
      .mockResolvedValueOnce(cachedStripeEntitlement as never)
      .mockResolvedValueOnce(activeStripeEntitlement as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    expect(mockFetchSubscriptionStatus).toHaveBeenNthCalledWith(
      1,
      'user-hash',
      '0x0000000000000000000000000000000000000002',
      signMessageMock,
      { appleEnvironment: 'Sandbox' }
    );
    expect(mockFetchSubscriptionStatus).toHaveBeenNthCalledWith(
      2,
      'user-hash',
      '0x0000000000000000000000000000000000000002',
      signMessageMock,
      { appleEnvironment: 'Sandbox', live: true }
    );
    expect(latestHookState?.subscription?.hasSubscription).toBe(true);
    expect(latestHookState?.subscription?.provider).toBe('stripe');
    expect(latestHookState?.subscription?.tier).toBe('basic');

    act(() => {
      tree!.unmount();
    });
  });

  it.each(['purchase', 'restore'])('verifies a %s by a user whose Stripe plan ended', async (action) => {
    mockFetchSubscriptionStatus.mockResolvedValue({
      ...baseEntitlement,
      provider: 'stripe',
      status: 'canceled',
      tier: 'basic',
      subscription_id: 'sub_old',
      updated_at: 2,
    } as never);

    let tree: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(React.createElement(HookHarness));
    });
    await flushEffects();

    if (action === 'restore') {
      mockGetAvailablePurchases.mockResolvedValue([purchase] as never);
      await act(async () => {
        await latestHookState!.restorePurchases!();
      });
    } else {
      let subscribePromise!: Promise<'cancelled' | 'error' | 'success'>;
      await act(async () => {
        subscribePromise = latestHookState!.subscribe({ tier: 'basic' });
        await Promise.resolve();
      });
      await act(async () => {
        await mockPurchaseUpdatedCallback!(purchase as any);
        await subscribePromise;
      });
    }
    expect(mockVerifyApplePurchase).toHaveBeenCalledTimes(1);

    act(() => {
      tree!.unmount();
    });
  });

  it('can force the Apple Sandbox purchase flow for debugging despite a Stripe entitlement', async () => {
    process.env.EXPO_PUBLIC_APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW = 'true';
    const stripeEntitlement = {
      ...baseEntitlement,
      has_subscription: true,
      access: true,
      provider: 'stripe',
      status: 'active',
      tier: 'pro',
      management: {
        provider: 'stripe',
        can_manage: true,
        label: 'Manage Subscription',
      },
      updated_at: 2,
    };

    mockFetchSubscriptionStatus.mockResolvedValue(stripeEntitlement as never);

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

    expect(mockRequestPurchase).toHaveBeenCalledWith({
      type: 'subs',
      request: {
        apple: {
          sku: 'pryv.basic',
          appAccountToken: 'token-123',
          andDangerouslyFinishTransactionAutomatically: false,
        },
      },
    });

    await act(async () => {
      await mockPurchaseUpdatedCallback!(purchase as any);
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('success');
    expect(mockVerifyApplePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'Sandbox',
        productId: 'pryv.basic',
        signedTransaction: 'a.b.c',
      })
    );
    expect(mockCreateStripePortalSession).not.toHaveBeenCalled();

    act(() => {
      tree!.unmount();
    });
  });

  it('surfaces unsupported local-testing Apple verify errors clearly', async () => {
    mockVerifyApplePurchase.mockRejectedValueOnce(
      new BillingApiError(
        'Xcode/local StoreKit transactions are not supported by this backend. Use a real Apple Sandbox or TestFlight purchase instead.',
        400,
        {
          error:
            'Xcode/local StoreKit transactions are not supported by this backend. Use a real Apple Sandbox or TestFlight purchase instead.',
          code: 'APPLE_LOCAL_TESTING_UNSUPPORTED',
          retryable: false,
          environment: 'LocalTesting',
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

    await act(async () => {
      await mockPurchaseUpdatedCallback!(purchase as any);
      await subscribePromise;
    });

    await expect(subscribePromise).resolves.toBe('error');
    expect(latestHookState?.error).toBe(
      'This Apple purchase came from Xcode local StoreKit testing, which cannot sync against the current backend. Use a real Sandbox or TestFlight purchase to verify end-to-end billing.'
    );

    act(() => {
      tree!.unmount();
    });
  });

  it('prefers the StoreKit transaction environment over a Production default', () => {
    expect(
      resolveApplePurchaseVerificationEnvironment(
        {
          ...purchase,
          environmentIOS: 'Sandbox',
        } as any,
        'Production'
      )
    ).toBe('Sandbox');
  });
});
