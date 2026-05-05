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

const LOWERCASE_BY_UNIT: Record<string, string> = {
  day: 'day',
  week: 'week',
  month: 'month',
  year: 'year',
};

const BILLING_CADENCE_BY_UNIT: Record<string, string> = {
  day: 'daily',
  week: 'weekly',
  month: 'monthly',
  year: 'yearly',
};

const SUBSCRIPTION_LOCALIZATION_PLACEHOLDERS = new Set(['english']);

const formatQuantity = (quantity: number) =>
  Number.isInteger(quantity)
    ? String(quantity)
    : String(quantity).replace(/\.0+$/, '');

const pluralize = (unit: string, quantity: number) =>
  quantity === 1 ? unit : `${unit}s`;

const parseDurationLabel = (durationLabel?: string | null) => {
  const normalized = String(durationLabel ?? '').trim().toLowerCase();
  const match = normalized.match(/^(\d+(?:\.\d+)?)\s+([a-z]+)s?$/);
  if (!match) {
    return null;
  }

  const quantity = Number(match[1]);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }

  const rawUnit = match[2];
  const knownSingularUnit =
    LOWERCASE_BY_UNIT[rawUnit] || BILLING_CADENCE_BY_UNIT[rawUnit];
  const unit = knownSingularUnit
    ? rawUnit
    : rawUnit.endsWith('s')
    ? rawUnit.slice(0, -1)
    : rawUnit;

  return {
    quantity,
    unit,
  };
};

const getPricePeriodLabel = (durationLabel: string) => {
  const parsed = parseDurationLabel(durationLabel);
  if (!parsed) {
    return null;
  }

  const unit = LOWERCASE_BY_UNIT[parsed.unit] ?? parsed.unit;
  return parsed.quantity === 1
    ? unit
    : `${formatQuantity(parsed.quantity)} ${pluralize(unit, parsed.quantity)}`;
};

const priceAlreadyIncludesCadence = (price: string) =>
  /(?:\/|\bper\b|\bdaily\b|\bweekly\b|\bmonthly\b|\byearly\b|\bday\b|\bweek\b|\bmonth\b|\byear\b)/i.test(
    price
  );

const formatSubscriptionPriceWithPeriod = (
  displayPrice: string,
  durationLabel: string
) => {
  const trimmedPrice = displayPrice.trim();
  if (!trimmedPrice || priceAlreadyIncludesCadence(trimmedPrice)) {
    return trimmedPrice;
  }

  const periodLabel = getPricePeriodLabel(durationLabel);
  return periodLabel ? `${trimmedPrice} / ${periodLabel}` : trimmedPrice;
};

const getStoreProductText = (
  fallback: string,
  ...values: (string | null | undefined)[]
) => {
  for (const value of values) {
    const trimmedValue = String(value ?? '').trim();
    if (
      trimmedValue &&
      !SUBSCRIPTION_LOCALIZATION_PLACEHOLDERS.has(trimmedValue.toLowerCase())
    ) {
      return trimmedValue;
    }
  }

  return fallback;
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

export function formatSubscriptionBillingCadence(durationLabel?: string | null) {
  const parsed = parseDurationLabel(durationLabel);
  if (!parsed) {
    return 'monthly';
  }

  if (parsed.quantity === 1) {
    return BILLING_CADENCE_BY_UNIT[parsed.unit] ?? `every ${parsed.unit}`;
  }

  const unit = LOWERCASE_BY_UNIT[parsed.unit] ?? parsed.unit;
  return `every ${formatQuantity(parsed.quantity)} ${pluralize(
    unit,
    parsed.quantity
  )}`;
}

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

    const durationLabel = getDurationLabel(storeProduct);
    const displayPrice = storeProduct.displayPrice || fallbackProduct.formattedPrice;

    return [
      {
        ...fallbackProduct,
        productId: storeProduct.id,
        title: getStoreProductText(
          fallbackProduct.title,
          storeProduct.displayNameIOS,
          storeProduct.displayName,
          storeProduct.title
        ),
        subtitle: getStoreProductText(
          fallbackProduct.subtitle,
          storeProduct.description
        ),
        price:
          typeof storeProduct.price === 'number'
            ? storeProduct.price
            : fallbackProduct.price,
        currency: storeProduct.currency || fallbackProduct.currency,
        formattedPrice: storeProduct.displayPrice
          ? formatSubscriptionPriceWithPeriod(displayPrice, durationLabel)
          : displayPrice,
        durationLabel,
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
    return { kind: 'subscribe', label: `Purchase ${planLabel}`, disabled: false };
  }

  if (!activeTier || activeTier === 'free') {
    return { kind: 'subscribe', label: `Purchase ${planLabel}`, disabled: false };
  }

  return {
    kind: 'subscribe',
    label: planTier === 'pro' ? 'Purchase Pro' : 'Purchase Basic',
    disabled: false,
  };
}

export function getTierFromProductId(productId?: string | null): Tier | undefined {
  if (!productId) {
    return undefined;
  }
  return PRODUCT_ID_TO_TIER[productId];
}
