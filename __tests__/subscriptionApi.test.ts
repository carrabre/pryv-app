jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
  },
}));

import {
  getAppleVerifyErrorMessage,
  parseAppleVerifyError,
  resolveAppleIapContext,
  type SubscriptionStatusResponse,
} from '@/subscriptions/api';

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
      })
    ).toEqual({
      error: 'Apple server verification is temporarily unavailable. Please try again shortly.',
      code: 'APPLE_VERIFICATION_RETRYABLE',
      retryable: true,
      verificationStatus: 'retryable_verification_failure',
      environment: 'Sandbox',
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
        expected_app_account_token: 'server-token',
      })
    ).toEqual({
      error: 'Bundle ID mismatch',
      code: 'APPLE_VERIFICATION_INVALID',
      retryable: false,
      verificationStatus: 'invalid_app_identifier',
      environment: 'Production',
      expectedAppAccountToken: 'server-token',
    });
  });

  it('formats retryable Apple verify errors with restore-oriented copy', () => {
    expect(
      getAppleVerifyErrorMessage({
        code: 'APPLE_VERIFICATION_RETRYABLE',
        retryable: true,
        verificationStatus: 'retryable_verification_failure',
      })
    ).toBe(
      'Apple server verification is temporarily unavailable. Your purchase has not synced yet. Pull to refresh or use Restore Purchases in a moment.'
    );
  });
});
