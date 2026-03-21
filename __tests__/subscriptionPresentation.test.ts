import {
  buildSubscriptionProductCatalog,
  getSubscriptionPlanAction,
} from '@/subscriptions/presentation';

describe('subscription presentation', () => {
  it('builds the catalog only from StoreKit-loaded supported products', () => {
    const catalog = buildSubscriptionProductCatalog([
      {
        id: 'pryv.basic',
        title: 'Localized Basic',
        displayNameIOS: 'Localized Basic Plan',
        description: 'Localized StoreKit description',
        displayPrice: '$10.99',
        price: 10.99,
        currency: 'USD',
        subscriptionPeriodNumberIOS: '1',
        subscriptionPeriodUnitIOS: 'month',
      },
    ]);

    expect(catalog[0]).toMatchObject({
      productId: 'pryv.basic',
      title: 'Localized Basic Plan',
      subtitle: 'Localized StoreKit description',
      formattedPrice: '$10.99',
      durationLabel: '1 Month',
    });
    expect(catalog[0].features.length).toBeGreaterThan(0);
    expect(catalog).toHaveLength(1);
  });

  it('ignores unsupported or unloaded StoreKit products', () => {
    const catalog = buildSubscriptionProductCatalog([
      {
        id: 'pryv.pro',
        title: 'Localized Pro',
        description: 'Localized Pro description',
        displayPrice: '$29.99',
        currency: 'USD',
      },
      {
        id: 'pryv.pro.weekly',
        title: 'Legacy Weekly',
        description: 'Should not render',
        displayPrice: '$9.99',
        currency: 'USD',
      },
    ]);

    expect(catalog).toEqual([
      expect.objectContaining({
        tier: 'pro',
        productId: 'pryv.pro',
      }),
    ]);
  });

  it('suppresses purchase actions for Stripe-managed accounts on the Apple purchase platform', () => {
    expect(
      getSubscriptionPlanAction({
        activeTier: 'basic',
        hasPaidSubscription: true,
        isApplePurchasePlatform: true,
        planTier: 'basic',
        provider: 'stripe',
      })
    ).toEqual({
      kind: 'current',
      label: 'Current Plan on Stripe',
      disabled: true,
    });

    expect(
      getSubscriptionPlanAction({
        activeTier: 'basic',
        hasPaidSubscription: true,
        isApplePurchasePlatform: true,
        planTier: 'pro',
        provider: 'stripe',
      })
    ).toEqual({
      kind: 'unavailable',
      label: 'Managed in Stripe',
      disabled: true,
    });
  });

  it('locks Apple-managed plans behind Apple billing management', () => {
    expect(
      getSubscriptionPlanAction({
        activeTier: 'basic',
        hasPaidSubscription: true,
        isApplePurchasePlatform: true,
        planTier: 'basic',
        provider: 'apple',
      })
    ).toEqual({
      kind: 'current',
      label: 'Current Apple Plan',
      disabled: true,
    });

    expect(
      getSubscriptionPlanAction({
        activeTier: 'basic',
        hasPaidSubscription: true,
        isApplePurchasePlatform: true,
        planTier: 'pro',
        provider: 'apple',
      })
    ).toEqual({
      kind: 'unavailable',
      label: 'Managed in Apple',
      disabled: true,
    });
  });
});
