import type { SubscriptionStatus } from '@/services/stripeService';

type ServerEntitlementPayload =
  | {
      access?: boolean;
      cancelAt?: number | null;
      cancelAtPeriodEnd?: boolean;
      cancel_at?: number | null;
      cancel_at_period_end?: boolean;
      canceledAt?: number | null;
      canceled_at?: number | null;
      cancelRequestedAt?: number | null;
      cancel_requested_at?: number | null;
      cancelledAt?: number | null;
      cancelled_at?: number | null;
      currentPeriodEnd?: number | null;
      currentPeriodStart?: number | null;
      current_period_end?: number | null;
      current_period_start?: number | null;
      lifecycleStatus?: string | null;
      lifecycle_status?: string | null;
      startedAt?: number | null;
      started_at?: number | null;
      renewsAt?: number | null;
      renews_at?: number | null;
      endedAt?: number | null;
      ended_at?: number | null;
      gracePeriodEndsAt?: number | null;
      grace_period_ends_at?: number | null;
      billingRetryStartedAt?: number | null;
      billing_retry_started_at?: number | null;
      holdStartedAt?: number | null;
      hold_started_at?: number | null;
      pausedFrom?: number | null;
      paused_from?: number | null;
      pausedUntil?: number | null;
      paused_until?: number | null;
      lastRenewedAt?: number | null;
      last_renewed_at?: number | null;
      lastChangedAt?: number | null;
      last_changed_at?: number | null;
      lastStoreEventAt?: number | null;
      last_store_event_at?: number | null;
      lastVerifiedAt?: number | null;
      last_verified_at?: number | null;
      willRenew?: boolean;
      will_renew?: boolean;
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
      change?: Record<string, unknown> | null;
      pendingChange?: Record<string, unknown> | null;
      pending_change?: Record<string, unknown> | null;
      management?: Record<string, unknown> | null;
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
const ACTIVE_LIFECYCLE_STATUSES = new Set([
  'active_renewing',
  'active_cancelled',
  'active_grace',
]);

const getOptionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const getOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

const getOptionalBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

const normalizeLifecycleChange = (value: unknown) => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  return {
    type: getOptionalString(record.type),
    effectiveNow: getOptionalBoolean(record.effective_now ?? record.effectiveNow),
    effective_now: getOptionalBoolean(record.effective_now ?? record.effectiveNow),
    effectiveAt: getOptionalNumber(record.effective_at ?? record.effectiveAt),
    effective_at: getOptionalNumber(record.effective_at ?? record.effectiveAt),
    fromTier: getOptionalString(record.from_tier ?? record.fromTier),
    from_tier: getOptionalString(record.from_tier ?? record.fromTier),
    toTier: getOptionalString(record.to_tier ?? record.toTier),
    to_tier: getOptionalString(record.to_tier ?? record.toTier),
  };
};

const normalizeManagement = (value: unknown) => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  return {
    provider: getOptionalString(record.provider),
    canManage: getOptionalBoolean(record.can_manage ?? record.canManage),
    can_manage: getOptionalBoolean(record.can_manage ?? record.canManage),
    label: getOptionalString(record.label),
  };
};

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

  if (typeof entitlement.access === 'boolean') {
    return entitlement.access;
  }

  const lifecycleStatus = String(
    entitlement.lifecycle_status ?? entitlement.lifecycleStatus ?? ''
  )
    .trim()
    .toLowerCase();
  if (ACTIVE_LIFECYCLE_STATUSES.has(lifecycleStatus)) {
    return true;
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

  if (typeof entitlement.access === 'boolean') {
    return entitlement.access;
  }

  const lifecycleStatus = String(
    entitlement.lifecycle_status ?? entitlement.lifecycleStatus ?? ''
  )
    .trim()
    .toLowerCase();

  const status = String(entitlement.status ?? '')
    .trim()
    .toLowerCase();

  return (
    entitlement.isActive === true ||
    ACTIVE_LIFECYCLE_STATUSES.has(lifecycleStatus) ||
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
      access: false,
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
  const normalizedChange = normalizeLifecycleChange(entitlement.change);
  const normalizedPendingChange = normalizeLifecycleChange(
    entitlement.pending_change ?? entitlement.pendingChange
  );

  return {
    hasSubscription,
    provider: entitlement.provider as SubscriptionStatus['provider'],
    status,
    access: getOptionalBoolean(entitlement.access),
    lifecycleStatus: getOptionalString(
      entitlement.lifecycle_status ?? entitlement.lifecycleStatus
    ),
    lifecycle_status: getOptionalString(
      entitlement.lifecycle_status ?? entitlement.lifecycleStatus
    ),
    willRenew: getOptionalBoolean(entitlement.will_renew ?? entitlement.willRenew),
    will_renew: getOptionalBoolean(entitlement.will_renew ?? entitlement.willRenew),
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
    startedAt: getOptionalNumber(entitlement.started_at ?? entitlement.startedAt),
    renewsAt: getOptionalNumber(entitlement.renews_at ?? entitlement.renewsAt),
    endedAt: getOptionalNumber(entitlement.ended_at ?? entitlement.endedAt),
    cancelRequestedAt: getOptionalNumber(
      entitlement.cancel_requested_at ?? entitlement.cancelRequestedAt
    ),
    cancelledAt: getOptionalNumber(
      entitlement.cancelled_at ?? entitlement.cancelledAt
    ),
    gracePeriodEndsAt: getOptionalNumber(
      entitlement.grace_period_ends_at ?? entitlement.gracePeriodEndsAt
    ),
    billingRetryStartedAt: getOptionalNumber(
      entitlement.billing_retry_started_at ?? entitlement.billingRetryStartedAt
    ),
    holdStartedAt: getOptionalNumber(
      entitlement.hold_started_at ?? entitlement.holdStartedAt
    ),
    pausedFrom: getOptionalNumber(entitlement.paused_from ?? entitlement.pausedFrom),
    pausedUntil: getOptionalNumber(entitlement.paused_until ?? entitlement.pausedUntil),
    lastRenewedAt: getOptionalNumber(
      entitlement.last_renewed_at ?? entitlement.lastRenewedAt
    ),
    lastChangedAt: getOptionalNumber(
      entitlement.last_changed_at ?? entitlement.lastChangedAt
    ),
    lastStoreEventAt: getOptionalNumber(
      entitlement.last_store_event_at ?? entitlement.lastStoreEventAt
    ),
    lastVerifiedAt: getOptionalNumber(
      entitlement.last_verified_at ?? entitlement.lastVerifiedAt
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
    change: normalizedChange,
    pendingChange: normalizedPendingChange,
    pending_change: normalizedPendingChange,
    management: normalizeManagement(entitlement.management),
  };
}
