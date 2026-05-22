jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
  },
}));

process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL = 'https://api.pryv.ai';

import type { SubscriptionStatusResponse } from '@/subscriptions/api';

const {
  createStripePortalSession,
  fetchSubscriptionStatus,
  getAppleVerifyErrorMessage,
  parseAppleVerifyError,
  resolveAppleIapContext,
  SUBSCRIPTION_API_TIMEOUT_MS,
  verifyApplePurchase,
} = require('@/subscriptions/api');

const flushPromises = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('subscription api helpers', () => {
  it('normalizes backend appleIapContext metadata', () => {
    const payload: SubscriptionStatusResponse = {
      has_subscription: false,
      appleIapContext: {
        appAccountToken: ' token-123 ',
        productIds: ['pryv.basic', 'pryv.pro', 'pryv.basic', ''],
      },
    };

    expect(resolveAppleIapContext(payload)).toEqual({
      appAccountToken: 'token-123',
      productIds: ['pryv.basic', 'pryv.pro'],
    });
  });

  it('supports snake_case apple_iap_context fields', () => {
    const payload: SubscriptionStatusResponse = {
      has_subscription: true,
      apple_iap_context: {
        app_account_token: 'server-token',
        product_ids: ['pryv.pro'],
      },
    };

    expect(resolveAppleIapContext(payload)).toEqual({
      appAccountToken: 'server-token',
      productIds: ['pryv.pro'],
    });
  });

  it('returns null when backend apple IAP context is missing', () => {
    expect(resolveAppleIapContext(null)).toBeNull();
    expect(
      resolveAppleIapContext({
        has_subscription: false,
      })
    ).toBeNull();
  });

  it('returns null when backend apple IAP context only contains blank values', () => {
    expect(
      resolveAppleIapContext({
        has_subscription: false,
        appleIapContext: {
          appAccountToken: '   ',
          productIds: [' ', ''],
        },
      })
    ).toBeNull();
  });

  it('parses structured retryable Apple verify errors', () => {
    expect(
      parseAppleVerifyError({
        error: 'Apple server verification is temporarily unavailable. Please try again shortly.',
        code: 'APPLE_VERIFICATION_RETRYABLE',
        retryable: true,
        verificationStatus: 'retryable_verification_failure',
        environment: 'Sandbox',
        requestedEnvironment: 'Production',
        detectedEnvironment: 'Sandbox',
        attemptedEnvironments: ['Production', 'Sandbox'],
        retriedEnvironment: 'Sandbox',
      })
    ).toEqual({
      error: 'Apple server verification is temporarily unavailable. Please try again shortly.',
      code: 'APPLE_VERIFICATION_RETRYABLE',
      retryable: true,
      verificationStatus: 'retryable_verification_failure',
      environment: 'Sandbox',
      requestedEnvironment: 'Production',
      detectedEnvironment: 'Sandbox',
      attemptedEnvironments: ['Production', 'Sandbox'],
      retriedEnvironment: 'Sandbox',
      expectedAppAccountToken: undefined,
    });
  });

  it('supports snake_case Apple verify error fields', () => {
    expect(
      parseAppleVerifyError({
        error: 'Bundle ID mismatch',
        code: 'APPLE_VERIFICATION_INVALID',
        retryable: false,
        verification_status: 'invalid_app_identifier',
        environment: 'Production',
        requested_environment: 'Production',
        detected_environment: 'Sandbox',
        attempted_environments: ['Production', 'Sandbox'],
        retried_environment: 'Sandbox',
        expected_app_account_token: 'server-token',
      })
    ).toEqual({
      error: 'Bundle ID mismatch',
      code: 'APPLE_VERIFICATION_INVALID',
      retryable: false,
      verificationStatus: 'invalid_app_identifier',
      environment: 'Production',
      requestedEnvironment: 'Production',
      detectedEnvironment: 'Sandbox',
      attemptedEnvironments: ['Production', 'Sandbox'],
      retriedEnvironment: 'Sandbox',
      expectedAppAccountToken: 'server-token',
    });
  });

  it('formats retryable Apple verify errors with refresh-oriented copy', () => {
    expect(
      getAppleVerifyErrorMessage({
        code: 'APPLE_VERIFICATION_RETRYABLE',
        retryable: true,
        verificationStatus: 'retryable_verification_failure',
      })
    ).toBe(
      'Apple finished the purchase flow, but Pryv could not confirm it with the server yet. Pull to refresh in a moment.'
    );
  });

  it('formats environment mismatches in Apple verify errors', () => {
    expect(
      getAppleVerifyErrorMessage({
        code: 'APPLE_VERIFICATION_INVALID',
        retryable: false,
        verificationStatus: 'invalid_certificate',
        requestedEnvironment: 'Production',
        detectedEnvironment: 'Sandbox',
      })
    ).toBe(
      'Apple purchase verification used the Production environment, but the transaction looks like Sandbox. Update the Apple IAP environment for this build, then refresh again.'
    );
  });

  it('times out subscription status requests with a BillingApiError', async () => {
    jest.useFakeTimers();
    const originalFetch = global.fetch;
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });

    global.fetch = jest.fn((_url, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(abortError));
      });
    }) as typeof global.fetch;

    try {
      const promise = fetchSubscriptionStatus(
        'user-hash',
        '0x0000000000000000000000000000000000000002',
        jest.fn().mockResolvedValue('signature')
      );

      await flushPromises();
      jest.advanceTimersByTime(SUBSCRIPTION_API_TIMEOUT_MS);
      await flushPromises();

      await expect(promise).rejects.toMatchObject({
        message: 'Timed out while checking subscription status. Please try again.',
        status: 408,
        body: expect.objectContaining({
          code: 'REQUEST_TIMEOUT',
        }),
      });
    } finally {
      jest.useRealTimers();
      global.fetch = originalFetch;
    }
  });

  it('times out Apple verification requests with a BillingApiError', async () => {
    jest.useFakeTimers();
    const originalFetch = global.fetch;
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });

    global.fetch = jest.fn((_url, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(abortError));
      });
    }) as typeof global.fetch;

    try {
      const promise = verifyApplePurchase({
        userId: 'user-hash',
        walletAddress: '0x0000000000000000000000000000000000000002',
        signMessage: jest.fn().mockResolvedValue('signature'),
        signedTransaction: 'a.b.c',
        productId: 'pryv.basic',
      });

      await flushPromises();
      jest.advanceTimersByTime(SUBSCRIPTION_API_TIMEOUT_MS);
      await flushPromises();

      await expect(promise).rejects.toMatchObject({
        message:
          'Timed out while verifying your Apple purchase. Pull to refresh or try again in a moment.',
        status: 408,
        body: expect.objectContaining({
          code: 'REQUEST_TIMEOUT',
        }),
      });
    } finally {
      jest.useRealTimers();
      global.fetch = originalFetch;
    }
  });

  it('sends wallet auth headers and compatibility query params when fetching subscription status', async () => {
    const originalFetch = global.fetch;
    const signMessage = jest.fn().mockResolvedValue('signature');
    const responsePayload = {
      has_subscription: false,
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue(responsePayload),
    }) as typeof global.fetch;

    try {
      await fetchSubscriptionStatus(
        'user-hash',
        '0x0000000000000000000000000000000000000009',
        signMessage
      );

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [requestUrl, requestInit] = (global.fetch as jest.Mock).mock.calls[0];
      const parsedUrl = new URL(String(requestUrl));

      expect(parsedUrl.searchParams.get('userId')).toBe('user-hash');
      expect(parsedUrl.searchParams.get('refresh')).toBeNull();
      expect(parsedUrl.searchParams.get('appleEnvironment')).toBeNull();
      expect(parsedUrl.searchParams.get('walletAddress')).toBe(
        '0x0000000000000000000000000000000000000009'
      );
      expect(parsedUrl.searchParams.get('message')).toContain('action=subscription_status');
      expect(parsedUrl.searchParams.get('signature')).toBe('signature');
      expect(requestInit?.headers).toMatchObject({
        Accept: 'application/json',
        'x-wallet-address': '0x0000000000000000000000000000000000000009',
        'x-auth-message': expect.stringContaining('action=subscription_status'),
        'x-auth-sig': 'signature',
      });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('adds refresh=live when explicitly requesting a live subscription status refresh', async () => {
    const originalFetch = global.fetch;
    const signMessage = jest.fn().mockResolvedValue('signature');

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({ has_subscription: false }),
    }) as typeof global.fetch;

    try {
      await fetchSubscriptionStatus(
        'user-hash',
        '0x0000000000000000000000000000000000000009',
        signMessage,
        { appleEnvironment: 'Production', live: true }
      );

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [requestUrl] = (global.fetch as jest.Mock).mock.calls[0];
      const parsedUrl = new URL(String(requestUrl));

      expect(parsedUrl.searchParams.get('refresh')).toBe('live');
      expect(parsedUrl.searchParams.get('appleEnvironment')).toBe('Production');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('sends wallet auth headers when verifying Apple purchases', async () => {
    const originalFetch = global.fetch;
    const signMessage = jest.fn().mockResolvedValue('signature');
    const responsePayload = {
      has_subscription: true,
      provider: 'apple',
      status: 'active',
      tier: 'basic',
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue(responsePayload),
    }) as typeof global.fetch;

    try {
      await verifyApplePurchase({
        userId: 'user-hash',
        walletAddress: '0x0000000000000000000000000000000000000009',
        signMessage,
        signedTransaction: 'a.b.c',
        productId: 'pryv.basic',
        appAccountToken: 'token-123',
        debugSessionId: 'iap-purchase-test',
        debugStep: 'purchase.verify.request',
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [requestUrl, requestInit] = (global.fetch as jest.Mock).mock.calls[0];

      expect(String(requestUrl)).toBe('https://api.pryv.ai/apple-iap/verify');
      expect(requestInit?.headers).toMatchObject({
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-wallet-address': '0x0000000000000000000000000000000000000009',
        'x-auth-message': expect.stringContaining('action=apple_iap_verify'),
        'x-auth-sig': 'signature',
        'x-pryv-tee-auth-message': expect.stringContaining('action=apple_iap_verify'),
        'x-pryv-tee-auth-signature': 'signature',
        'x-apple-iap-debug-session': 'iap-purchase-test',
      });
      expect(JSON.parse(String(requestInit?.body))).toMatchObject({
        userId: 'user-hash',
        walletAddress: '0x0000000000000000000000000000000000000009',
        authMessage: expect.stringContaining('action=apple_iap_verify'),
        signature: 'signature',
        signedTransaction: 'a.b.c',
        productId: 'pryv.basic',
        appAccountToken: 'token-123',
        debugSessionId: 'iap-purchase-test',
        debugStep: 'purchase.verify.request',
      });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('uses the mobile Stripe portal endpoint with backend-compatible wallet auth headers', async () => {
    const originalFetch = global.fetch;
    const signMessage = jest.fn().mockResolvedValue('signature');

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        url: 'https://billing.stripe.com/session/test',
      }),
    }) as typeof global.fetch;

    try {
      await expect(
        createStripePortalSession({
          userId: 'user-hash',
          walletAddress: '0x0000000000000000000000000000000000000009',
          signMessage,
          returnUrl: 'pryvapp://manage',
        })
      ).resolves.toBe('https://billing.stripe.com/session/test');

      expect(signMessage).toHaveBeenCalledWith(
        expect.stringContaining('action=stripe_create_portal_session')
      );
      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [requestUrl, requestInit] = (global.fetch as jest.Mock).mock.calls[0];

      expect(String(requestUrl)).toBe(
        'https://api.pryv.ai/api/mobile/create-portal-session'
      );
      expect(requestInit?.headers).toMatchObject({
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-wallet-address': '0x0000000000000000000000000000000000000009',
        'x-auth-message': expect.stringContaining(
          'action=stripe_create_portal_session'
        ),
        'x-auth-sig': 'signature',
        'x-pryv-tee-auth-message': expect.stringContaining(
          'action=stripe_create_portal_session'
        ),
        'x-pryv-tee-auth-signature': 'signature',
      });
      expect(JSON.parse(String(requestInit?.body))).toMatchObject({
        userId: 'user-hash',
        returnUrl: 'pryvapp://manage',
        walletAddress: '0x0000000000000000000000000000000000000009',
        authMessage: expect.stringContaining(
          'action=stripe_create_portal_session'
        ),
        signature: 'signature',
      });
    } finally {
      global.fetch = originalFetch;
    }
  });
});
