import {
  getEntitlementHasSubscription,
  mapEntitlementToSubscriptionStatus,
} from '@/subscriptions/normalize';

describe('subscription normalization', () => {
  it('normalizes mixed Apple entitlement fields into the shared subscription model', () => {
    const status = mapEntitlementToSubscriptionStatus({
      provider: 'apple',
      status: 'active',
      lifecycle_status: 'ACTIVE_CANCELLED',
      access: true,
      tier: 'pro',
      productId: 'pryv.pro',
      subscription_id: 'sub_123',
      started_at: 50,
      currentPeriodEnd: 200,
      current_period_start: 100,
      expires_at: 200,
      renews_at: null,
      ended_at: null,
      cancel_requested_at: 125,
      management: {
        provider: 'apple',
        can_manage: true,
        label: 'Manage on Apple',
      },
      pending_change: {
        type: 'downgrade',
        effective_at: 200,
        effective_now: false,
        from_tier: 'pro',
        to_tier: 'basic',
      },
      updatedAt: 300,
      will_auto_renew: false,
      will_renew: false,
      hasPendingUpdate: true,
      ui_state: 'pending_activation',
      usdLeftInPeriod: 42,
      usdSpentInPeriod: 8,
      maxUsdSpent: 50,
    });

    expect(status).toMatchObject({
      hasSubscription: true,
      access: true,
      provider: 'apple',
      status: 'active',
      lifecycleStatus: 'ACTIVE_CANCELLED',
      lifecycle_status: 'ACTIVE_CANCELLED',
      tier: 'pro',
      productId: 'pryv.pro',
      planId: 'pryv.pro',
      priceId: 'pryv.pro',
      subscriptionId: 'sub_123',
      startedAt: 50,
      currentPeriodStart: 100,
      currentPeriodEnd: 200,
      expiresAt: 200,
      cancelRequestedAt: 125,
      updatedAt: 300,
      willAutoRenew: false,
      will_auto_renew: false,
      willRenew: false,
      will_renew: false,
      has_pending_update: true,
      management: {
        provider: 'apple',
        canManage: true,
        label: 'Manage on Apple',
      },
      pendingChange: {
        type: 'downgrade',
        effectiveAt: 200,
        effectiveNow: false,
        fromTier: 'pro',
        toTier: 'basic',
      },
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

  it('keeps Apple billing-retry subscriptions locked even when lifecycle metadata is present', () => {
    expect(
      getEntitlementHasSubscription({
        provider: 'apple',
        status: 'billing_retry',
        lifecycle_status: 'BILLING_RETRY',
        tier: 'pro',
        access: false,
      })
    ).toBe(false);
  });
});
