import type { SubscriptionStatus } from '@/services/stripeService';

type ServerEntitlementPayload =
  | {
      cancelAt?: number | null;
      cancelAtPeriodEnd?: boolean;
      cancel_at?: number | null;
      cancel_at_period_end?: boolean;
      canceledAt?: number | null;
      canceled_at?: number | null;
      currentPeriodEnd?: number | null;
      currentPeriodStart?: number | null;
      current_period_end?: number | null;
      current_period_start?: number | null;
      expiresAt?: number | null;
      expires_at?: number | null;
      hasPendingUpdate?: boolean;
      hasSubscription?: boolean;
      has_pending_update?: boolean;
      has_subscription?: boolean;
      isActive?: boolean;
      maxUsdSpent?: number;
      periodEnd?: number | null;
      planId?: string;
      plan_id?: string;
      priceId?: string;
      productId?: string;
      product_id?: string;
      provider?: string;
      status?: string;
      subscriptionId?: string;
      subscription_id?: string;
      tier?: string;
      uiState?: string | null;
      ui_state?: string | null;
      updatedAt?: number | null;
      updated_at?: number | null;
      usdLeftInPeriod?: number;
      usdSpentInPeriod?: number;
      willAutoRenew?: boolean;
      will_auto_renew?: boolean;
    }
  | null
  | undefined;

const ACTIVE_STATUSES = new Set([
  'active',
  'trialing',
  'grace_period',
  'billing_retry',
]);

const getOptionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const getOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

const getOptionalBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

export function getEntitlementHasSubscription(
  entitlement?: ServerEntitlementPayload
): boolean {
  if (!entitlement) {
    return false;
  }

  const explicit = entitlement.has_subscription ?? entitlement.hasSubscription;
  if (typeof explicit === 'boolean') {
    return explicit;
  }

  const status = String(entitlement.status ?? '')
    .trim()
    .toLowerCase();
  const tier = String(entitlement.tier ?? '')
    .trim()
    .toLowerCase();

  return ACTIVE_STATUSES.has(status) && tier !== '' && tier !== 'free';
}

export function getEntitlementUpdatedAt(
  entitlement?: ServerEntitlementPayload
): number | null {
  if (!entitlement) {
    return null;
  }

  const candidate = entitlement.updated_at ?? entitlement.updatedAt;
  return typeof candidate === 'number' && Number.isFinite(candidate)
    ? candidate
    : null;
}

export function isEntitlementActive(
  entitlement?: ServerEntitlementPayload
): boolean {
  if (!entitlement) {
    return false;
  }

  const status = String(entitlement.status ?? '')
    .trim()
    .toLowerCase();

  return (
    entitlement.isActive === true ||
    ACTIVE_STATUSES.has(status) ||
    getEntitlementHasSubscription(entitlement)
  );
}

export function mapEntitlementToSubscriptionStatus(
  entitlement?: ServerEntitlementPayload
): SubscriptionStatus {
  if (!entitlement) {
    return {
      hasSubscription: false,
      tier: 'free',
      isActive: false,
      usdLeftInPeriod: 0,
      usdSpentInPeriod: 0,
      maxUsdSpent: 0,
      updatedAt: undefined,
    };
  }

  const hasSubscription = getEntitlementHasSubscription(entitlement);
  const periodEnd = getOptionalNumber(
    entitlement.current_period_end ??
      entitlement.currentPeriodEnd ??
      entitlement.periodEnd ??
      entitlement.expires_at ??
      entitlement.expiresAt ??
      entitlement.current_period_start ??
      entitlement.currentPeriodStart
  );
  const productId = getOptionalString(
    entitlement.product_id ??
      entitlement.productId ??
      entitlement.plan_id ??
      entitlement.planId ??
      entitlement.priceId
  );
  const status =
    typeof entitlement.status === 'string'
      ? (entitlement.status as SubscriptionStatus['status'])
      : undefined;

  return {
    hasSubscription,
    provider: entitlement.provider as SubscriptionStatus['provider'],
    status,
    periodEnd,
    currentPeriodEnd: getOptionalNumber(
      entitlement.current_period_end ?? entitlement.currentPeriodEnd ?? periodEnd
    ),
    currentPeriodStart: getOptionalNumber(
      entitlement.current_period_start ?? entitlement.currentPeriodStart
    ),
    expiresAt: getOptionalNumber(
      entitlement.expires_at ?? entitlement.expiresAt ?? periodEnd
    ),
    tier: (entitlement.tier as SubscriptionStatus['tier']) ?? 'free',
    productId,
    priceId: productId,
    planId: productId,
    subscriptionId: getOptionalString(
      entitlement.subscription_id ?? entitlement.subscriptionId
    ),
    updatedAt: getEntitlementUpdatedAt(entitlement) ?? undefined,
    isActive: isEntitlementActive(entitlement),
    usdLeftInPeriod: getOptionalNumber(entitlement.usdLeftInPeriod) ?? 0,
    usdSpentInPeriod: getOptionalNumber(entitlement.usdSpentInPeriod) ?? 0,
    maxUsdSpent: getOptionalNumber(entitlement.maxUsdSpent) ?? 0,
    cancelAtPeriodEnd:
      entitlement.cancel_at_period_end ?? entitlement.cancelAtPeriodEnd ?? undefined,
    cancelAt: getOptionalNumber(entitlement.cancel_at ?? entitlement.cancelAt),
    canceledAt: getOptionalNumber(
      entitlement.canceled_at ?? entitlement.canceledAt
    ),
    cancel_at_period_end:
      entitlement.cancel_at_period_end ?? entitlement.cancelAtPeriodEnd ?? undefined,
    cancel_at: getOptionalNumber(entitlement.cancel_at ?? entitlement.cancelAt),
    canceled_at: getOptionalNumber(
      entitlement.canceled_at ?? entitlement.canceledAt
    ),
    ui_state: getOptionalString(entitlement.ui_state ?? entitlement.uiState),
    uiState: getOptionalString(entitlement.ui_state ?? entitlement.uiState),
    has_pending_update:
      entitlement.has_pending_update ?? entitlement.hasPendingUpdate ?? undefined,
    willAutoRenew: getOptionalBoolean(
      entitlement.will_auto_renew ?? entitlement.willAutoRenew
    ),
    will_auto_renew: getOptionalBoolean(
      entitlement.will_auto_renew ?? entitlement.willAutoRenew
    ),
  };
}
