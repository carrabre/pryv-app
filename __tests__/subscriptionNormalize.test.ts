import {
  getEntitlementHasSubscription,
  mapEntitlementToSubscriptionStatus,
} from '@/subscriptions/normalize';

describe('subscription normalization', () => {
  it('normalizes mixed Apple entitlement fields into the shared subscription model', () => {
    const status = mapEntitlementToSubscriptionStatus({
      provider: 'apple',
      status: 'active',
      tier: 'pro',
      productId: 'pryv.pro',
      subscription_id: 'sub_123',
      currentPeriodEnd: 200,
      current_period_start: 100,
      expires_at: 200,
      updatedAt: 300,
      will_auto_renew: true,
      hasPendingUpdate: true,
      ui_state: 'pending_activation',
      usdLeftInPeriod: 42,
      usdSpentInPeriod: 8,
      maxUsdSpent: 50,
    });

    expect(status).toMatchObject({
      hasSubscription: true,
      provider: 'apple',
      status: 'active',
      tier: 'pro',
      productId: 'pryv.pro',
      planId: 'pryv.pro',
      priceId: 'pryv.pro',
      subscriptionId: 'sub_123',
      currentPeriodStart: 100,
      currentPeriodEnd: 200,
      expiresAt: 200,
      updatedAt: 300,
      willAutoRenew: true,
      will_auto_renew: true,
      has_pending_update: true,
      ui_state: 'pending_activation',
      usdLeftInPeriod: 42,
      usdSpentInPeriod: 8,
      maxUsdSpent: 50,
    });
  });

  it('infers paid entitlement when backend omits has_subscription but returns an active paid tier', () => {
    expect(
      getEntitlementHasSubscription({
        provider: 'apple',
        status: 'active',
        tier: 'basic',
      })
    ).toBe(true);

    expect(
      getEntitlementHasSubscription({
        provider: 'apple',
        status: 'expired',
        tier: 'basic',
      })
    ).toBe(false);
  });
});
