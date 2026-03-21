import { resolveSubscriptionPurchasePlatform } from '@/subscriptions/constants';

describe('subscription purchase platform', () => {
  it('prefers Apple IAP on iOS when Apple billing is enabled', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: true,
        platformOs: 'ios',
        stripeCheckoutEnabled: true,
      })
    ).toBe('apple');
  });

  it('does not fall back to Stripe checkout on iOS when Apple billing is disabled', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: false,
        platformOs: 'ios',
        stripeCheckoutEnabled: true,
      })
    ).toBe('none');
  });

  it('uses Stripe checkout on non-iOS platforms when enabled', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: true,
        platformOs: 'android',
        stripeCheckoutEnabled: true,
      })
    ).toBe('stripe');
  });

  it('disables checkout entirely on non-iOS platforms when Stripe checkout is off', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: true,
        platformOs: 'android',
        stripeCheckoutEnabled: false,
      })
    ).toBe('none');
  });
});
