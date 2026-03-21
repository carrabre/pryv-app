jest.mock('react-native-iap', () => ({
  deepLinkToSubscriptions: jest.fn(),
  endConnection: jest.fn(),
  fetchProducts: jest.fn(),
  finishTransaction: jest.fn(),
  getAvailablePurchases: jest.fn(),
  getTransactionJwsIOS: jest.fn(),
  initConnection: jest.fn(),
  isUserCancelledError: jest.fn(),
  purchaseErrorListener: jest.fn(),
  purchaseUpdatedListener: jest.fn(),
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

import {
  getApprovedAppleProductIds,
  getApplePurchaseProductId,
} from '@/hooks/useAppleIapSubscription';

describe('apple IAP subscription helpers', () => {
  it('prefers backend-approved Apple product IDs without falling back to static SKUs', () => {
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
    ).toEqual([]);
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
});
