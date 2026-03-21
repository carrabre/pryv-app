import {
  SUBSCRIPTION_DURATION,
  SUBSCRIPTION_PRODUCTS,
  TIER_TO_PRODUCT_ID,
  type SubscriptionProduct,
  type Tier,
} from './constants';

export interface StoreSubscriptionProductLike {
  currency: string;
  description: string;
  displayName?: string | null;
  displayNameIOS?: string | null;
  displayPrice: string;
  id: string;
  price?: number | null;
  subscriptionPeriodNumberIOS?: string | null;
  subscriptionPeriodUnitIOS?: string | null;
  title: string;
}

export interface SubscriptionPlanAction {
  disabled: boolean;
  kind: 'current' | 'manage' | 'subscribe' | 'unavailable';
  label: string;
}

const PRODUCT_ID_TO_TIER = Object.entries(TIER_TO_PRODUCT_ID).reduce<
  Record<string, Tier>
>((acc, [tier, productId]) => {
  acc[productId] = tier as Tier;
  return acc;
}, {});

const TITLE_CASE_BY_UNIT: Record<string, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  year: 'Year',
};

const getDurationLabel = (
  product?: Pick<
    StoreSubscriptionProductLike,
    'subscriptionPeriodNumberIOS' | 'subscriptionPeriodUnitIOS'
  >
) => {
  const unit = String(product?.subscriptionPeriodUnitIOS ?? '')
    .trim()
    .toLowerCase();
  const quantity = Number(product?.subscriptionPeriodNumberIOS ?? 0);

  if (!unit || unit === 'empty' || !Number.isFinite(quantity) || quantity <= 0) {
    return SUBSCRIPTION_DURATION;
  }

  const label = TITLE_CASE_BY_UNIT[unit] ?? SUBSCRIPTION_DURATION;
  return quantity === 1 ? `1 ${label}` : `${quantity} ${label}s`;
};

export function buildSubscriptionProductCatalog(
  storeProducts?: readonly StoreSubscriptionProductLike[] | null
): SubscriptionProduct[] {
  const storeProductsByTier = new Map<Tier, StoreSubscriptionProductLike>();

  for (const product of storeProducts ?? []) {
    const tier = getTierFromProductId(product.id);
    if (!tier) {
      continue;
    }
    storeProductsByTier.set(tier, product);
  }

  return SUBSCRIPTION_PRODUCTS.flatMap((fallbackProduct) => {
    const storeProduct = storeProductsByTier.get(fallbackProduct.tier);
    if (!storeProduct) {
      return [];
    }

    return [
      {
        ...fallbackProduct,
        productId: storeProduct.id,
        title:
          storeProduct.displayNameIOS ||
          storeProduct.displayName ||
          storeProduct.title ||
          fallbackProduct.title,
        subtitle: storeProduct.description || fallbackProduct.subtitle,
        price:
          typeof storeProduct.price === 'number'
            ? storeProduct.price
            : fallbackProduct.price,
        currency: storeProduct.currency || fallbackProduct.currency,
        formattedPrice: storeProduct.displayPrice || fallbackProduct.formattedPrice,
        durationLabel: getDurationLabel(storeProduct),
      },
    ];
  });
}

export function getSubscriptionPlanAction(params: {
  activeTier?: 'basic' | 'free' | 'pro';
  hasPaidSubscription: boolean;
  isApplePurchasePlatform: boolean;
  planTier: Tier;
  provider?: 'apple' | 'stripe';
}): SubscriptionPlanAction {
  const {
    activeTier,
    hasPaidSubscription,
    isApplePurchasePlatform,
    planTier,
    provider,
  } = params;
  const planLabel = `${planTier.charAt(0).toUpperCase()}${planTier.slice(1)}`;

  if (hasPaidSubscription && activeTier === planTier) {
    if (provider === 'apple') {
      return { kind: 'current', label: 'Current Apple Plan', disabled: true };
    }
    if (provider === 'stripe') {
      return {
        kind: 'current',
        label: isApplePurchasePlatform ? 'Current Plan on Stripe' : 'Current Plan',
        disabled: true,
      };
    }
    return { kind: 'current', label: 'Current Plan', disabled: true };
  }

  if (provider === 'stripe' && hasPaidSubscription) {
    if (isApplePurchasePlatform) {
      return { kind: 'unavailable', label: 'Managed in Stripe', disabled: true };
    }
    return { kind: 'manage', label: 'Manage on Stripe', disabled: false };
  }

  if (provider === 'apple' && hasPaidSubscription) {
    return planTier === activeTier
      ? { kind: 'current', label: 'Current Apple Plan', disabled: true }
      : { kind: 'unavailable', label: 'Managed in Apple', disabled: true };
  }

  if (!hasPaidSubscription && isApplePurchasePlatform) {
    return { kind: 'subscribe', label: 'Subscribe with Apple', disabled: false };
  }

  if (!activeTier || activeTier === 'free') {
    return { kind: 'subscribe', label: `Subscribe to ${planLabel}`, disabled: false };
  }

  return {
    kind: 'subscribe',
    label: planTier === 'pro' ? 'Upgrade to Pro' : 'Switch to Basic',
    disabled: false,
  };
}

export function getTierFromProductId(productId?: string | null): Tier | undefined {
  if (!productId) {
    return undefined;
  }
  return PRODUCT_ID_TO_TIER[productId];
}
