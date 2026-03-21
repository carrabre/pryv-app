jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
  },
}));

import {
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
});
