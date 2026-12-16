type SubscriptionChangeLike = {
  type?: string | null;
  effectiveNow?: boolean | null;
  effective_now?: boolean | null;
  effectiveAt?: number | null;
  effective_at?: number | null;
  fromTier?: string | null;
  from_tier?: string | null;
  toTier?: string | null;
  to_tier?: string | null;
};

type SubscriptionManagementLike = {
  provider?: string | null;
  canManage?: boolean | null;
  can_manage?: boolean | null;
  label?: string | null;
};

type SubscriptionLike = {
  hasSubscription?: boolean;
  has_subscription?: boolean;
  provider?: string | null;
  tier?: string | null;
  status?: string | null;
  lifecycleStatus?: string | null;
  lifecycle_status?: string | null;
  ui_state?: string | null;
  uiState?: string | null;
  access?: boolean | null;
  cancelAtPeriodEnd?: boolean;
  cancel_at_period_end?: boolean;
  cancelAt?: number | null;
  cancel_at?: number | null;
  periodEnd?: number | null;
  currentPeriodEnd?: number | null;
  current_period_end?: number | null;
  expiresAt?: number | null;
  expires_at?: number | null;
  willAutoRenew?: boolean;
  will_auto_renew?: boolean;
  willRenew?: boolean | null;
  will_renew?: boolean | null;
  startedAt?: number | null;
  started_at?: number | null;
  renewsAt?: number | null;
  renews_at?: number | null;
  endedAt?: number | null;
  ended_at?: number | null;
  cancelRequestedAt?: number | null;
  cancel_requested_at?: number | null;
  cancelledAt?: number | null;
  cancelled_at?: number | null;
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
  change?: SubscriptionChangeLike | null;
  pendingChange?: SubscriptionChangeLike | null;
  pending_change?: SubscriptionChangeLike | null;
  management?: SubscriptionManagementLike | null;
};

const TITLE_CASE = (value?: string | null) =>
  value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : '';

const APPLE_ACTIVE_LIFECYCLE_STATUSES = new Set([
  'ACTIVE_RENEWING',
  'ACTIVE_CANCELLED',
  'ACTIVE_GRACE',
]);
const APPLE_VISIBLE_LIFECYCLE_STATUSES = new Set([
  ...APPLE_ACTIVE_LIFECYCLE_STATUSES,
  'BILLING_RETRY',
  'PAUSED',
  'ON_HOLD',
  'EXPIRED',
  'REVOKED',
  'REFUNDED',
  'PENDING',
]);
const APPLE_MANAGEABLE_LIFECYCLE_STATUSES = new Set([
  'ACTIVE_RENEWING',
  'ACTIVE_CANCELLED',
  'ACTIVE_GRACE',
  'BILLING_RETRY',
  'PAUSED',
  'ON_HOLD',
]);

type NormalizedChange = {
  type?: string;
  effectiveNow?: boolean;
  effectiveAt?: number;
  fromTier?: string;
  toTier?: string;
};

type NormalizedManagement = {
  provider?: string;
  canManage?: boolean;
  label?: string;
};

const getFiniteTimestamp = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const getNormalizedLifecycleStatus = (
  subscription?: SubscriptionLike | null
): string | undefined => {
  if (getEntitlementProvider(subscription) !== 'apple') {
    return undefined;
  }

  const lifecycleStatus = String(
    subscription?.lifecycleStatus ?? subscription?.lifecycle_status ?? ''
  )
    .trim()
    .toUpperCase();
  if (lifecycleStatus) {
    return lifecycleStatus;
  }

  const rawStatus = String(subscription?.status ?? '')
    .trim()
    .toLowerCase();
  if (rawStatus === 'active') {
    const willRenew =
      subscription?.willRenew ??
      subscription?.will_renew ??
      subscription?.willAutoRenew ??
      subscription?.will_auto_renew;
    return willRenew === false ? 'ACTIVE_CANCELLED' : 'ACTIVE_RENEWING';
  }
  if (rawStatus === 'grace_period') {
    return 'ACTIVE_GRACE';
  }
  if (rawStatus === 'billing_retry') {
    return 'BILLING_RETRY';
  }
  if (rawStatus === 'paused') {
    return 'PAUSED';
  }
  if (rawStatus === 'on_hold') {
    return 'ON_HOLD';
  }
  if (rawStatus === 'expired') {
    return 'EXPIRED';
  }
  if (rawStatus === 'revoked') {
    return 'REVOKED';
  }
  if (rawStatus === 'refunded') {
    return 'REFUNDED';
  }

  return undefined;
};

const normalizeChange = (
  change?: SubscriptionChangeLike | null
): NormalizedChange | null => {
  if (!change) {
    return null;
  }

  return {
    type: change.type ? String(change.type) : undefined,
    effectiveNow:
      typeof (change.effectiveNow ?? change.effective_now) === 'boolean'
        ? Boolean(change.effectiveNow ?? change.effective_now)
        : undefined,
    effectiveAt: getFiniteTimestamp(change.effectiveAt ?? change.effective_at),
    fromTier: change.fromTier ?? change.from_tier ?? undefined,
    toTier: change.toTier ?? change.to_tier ?? undefined,
  };
};

const normalizeManagement = (
  management?: SubscriptionManagementLike | null
): NormalizedManagement | null => {
  if (!management) {
    return null;
  }

  return {
    provider: management.provider ? String(management.provider) : undefined,
    canManage:
      typeof (management.canManage ?? management.can_manage) === 'boolean'
        ? Boolean(management.canManage ?? management.can_manage)
        : undefined,
    label: management.label ? String(management.label) : undefined,
  };
};

export function hasPaidEntitlement(subscription?: SubscriptionLike | null): boolean {
  if (!subscription) {
    return false;
  }

  if (typeof subscription.hasSubscription === 'boolean') {
    return subscription.hasSubscription;
  }

  if (typeof subscription.has_subscription === 'boolean') {
    return subscription.has_subscription;
  }

  if (typeof subscription.access === 'boolean') {
    return subscription.access;
  }

  return APPLE_ACTIVE_LIFECYCLE_STATUSES.has(
    getNormalizedLifecycleStatus(subscription) ?? ''
  );
}

export function getEntitlementProvider(
  subscription?: SubscriptionLike | null
): 'apple' | 'stripe' | undefined {
  const provider = String(subscription?.provider ?? '').trim().toLowerCase();
  if (provider === 'apple' || provider === 'stripe') {
    return provider;
  }
  return undefined;
}

export function getEntitlementTier(
  subscription?: SubscriptionLike | null
): 'free' | 'basic' | 'pro' | undefined {
  const tier = String(subscription?.tier ?? '').trim().toLowerCase();
  if (tier === 'free' || tier === 'basic' || tier === 'pro') {
    return tier;
  }
  return undefined;
}

export function getEntitlementLifecycleStatus(
  subscription?: SubscriptionLike | null
): string | undefined {
  return getNormalizedLifecycleStatus(subscription);
}

export function hasVisibleAppleEntitlementState(
  subscription?: SubscriptionLike | null
): boolean {
  const lifecycleStatus = getNormalizedLifecycleStatus(subscription);
  return lifecycleStatus ? APPLE_VISIBLE_LIFECYCLE_STATUSES.has(lifecycleStatus) : false;
}

export function isEntitlementEndingSoon(subscription?: SubscriptionLike | null): boolean {
  const lifecycleStatus = getNormalizedLifecycleStatus(subscription);
  if (lifecycleStatus === 'ACTIVE_CANCELLED') {
    return true;
  }

  if (!hasPaidEntitlement(subscription)) {
    return false;
  }

  const explicitCancellation =
    subscription?.cancelAtPeriodEnd ?? subscription?.cancel_at_period_end;
  if (typeof explicitCancellation === 'boolean') {
    return explicitCancellation;
  }

  const willAutoRenew =
    subscription?.willAutoRenew ?? subscription?.will_auto_renew;
  if (typeof willAutoRenew === 'boolean') {
    return !willAutoRenew;
  }

  const uiState = String(subscription?.ui_state ?? subscription?.uiState ?? '').toLowerCase();
  return uiState === 'cancelled_ending_soon';
}

export function getEntitlementPeriodEnd(
  subscription?: SubscriptionLike | null
): number | undefined {
  const candidate =
    subscription?.renewsAt ??
    subscription?.renews_at ??
    subscription?.periodEnd ??
    subscription?.currentPeriodEnd ??
    subscription?.current_period_end ??
    subscription?.expiresAt ??
    subscription?.expires_at;

  return typeof candidate === 'number' && Number.isFinite(candidate)
    ? candidate
    : undefined;
}

export function getEntitlementCancelAt(
  subscription?: SubscriptionLike | null
): number | undefined {
  const candidate =
    subscription?.cancelRequestedAt ??
    subscription?.cancel_requested_at ??
    subscription?.cancelledAt ??
    subscription?.cancelled_at ??
    subscription?.cancelAt ??
    subscription?.cancel_at;

  return typeof candidate === 'number' && Number.isFinite(candidate)
    ? candidate
    : undefined;
}

export function getEntitlementRenewalDetails(
  subscription?: SubscriptionLike | null
): {
  primaryLabel: 'Renews on' | 'Ends on' | 'Grace until' | 'Ended on' | 'Access until' | null;
  primaryTimestamp?: number;
  cancellationTimestamp?: number;
} {
  const lifecycleStatus = getNormalizedLifecycleStatus(subscription);
  const endedAt =
    getFiniteTimestamp(subscription?.endedAt ?? subscription?.ended_at) ??
    getEntitlementPeriodEnd(subscription);
  const graceEndsAt = getFiniteTimestamp(
    subscription?.gracePeriodEndsAt ?? subscription?.grace_period_ends_at
  );

  if (lifecycleStatus === 'ACTIVE_RENEWING') {
    const renewsAt = getEntitlementPeriodEnd(subscription);
    return {
      primaryLabel: renewsAt ? 'Renews on' : null,
      primaryTimestamp: renewsAt,
    };
  }

  if (lifecycleStatus === 'ACTIVE_CANCELLED') {
    const endsAt = getEntitlementPeriodEnd(subscription);
    return {
      primaryLabel: endsAt ? 'Ends on' : null,
      primaryTimestamp: endsAt,
      cancellationTimestamp: getEntitlementCancelAt(subscription),
    };
  }

  if (lifecycleStatus === 'ACTIVE_GRACE') {
    const primaryTimestamp = graceEndsAt ?? getEntitlementPeriodEnd(subscription);
    return {
      primaryLabel: primaryTimestamp ? 'Grace until' : null,
      primaryTimestamp,
    };
  }

  if (lifecycleStatus === 'EXPIRED' || lifecycleStatus === 'REVOKED' || lifecycleStatus === 'REFUNDED') {
    return {
      primaryLabel: endedAt ? 'Ended on' : null,
      primaryTimestamp: endedAt,
    };
  }

  if (!hasPaidEntitlement(subscription)) {
    return { primaryLabel: null };
  }

  const periodEnd = getEntitlementPeriodEnd(subscription);
  const cancelAt = getEntitlementCancelAt(subscription);

  if (isEntitlementEndingSoon(subscription)) {
    const primaryTimestamp = periodEnd ?? cancelAt;
    return {
      primaryLabel: primaryTimestamp ? 'Access until' : null,
      primaryTimestamp,
      cancellationTimestamp:
        cancelAt && primaryTimestamp && cancelAt !== primaryTimestamp
          ? cancelAt
          : undefined,
    };
  }

  return {
    primaryLabel: periodEnd ? 'Renews on' : null,
    primaryTimestamp: periodEnd,
  };
}

export function getAppleCancellationNoticeDetails(
  subscription?: SubscriptionLike | null
): {
  accessUntilTimestamp?: number;
  title: 'Apple cancellation confirmed';
} | null {
  if (getEntitlementProvider(subscription) !== 'apple') {
    return null;
  }

  if (getNormalizedLifecycleStatus(subscription) !== 'ACTIVE_CANCELLED') {
    return null;
  }

  return {
    title: 'Apple cancellation confirmed',
    accessUntilTimestamp: getEntitlementRenewalDetails(subscription).primaryTimestamp,
  };
}

export function getPendingEntitlementChange(
  subscription?: SubscriptionLike | null
): NormalizedChange | null {
  return normalizeChange(subscription?.pendingChange ?? subscription?.pending_change);
}

export function getEntitlementManagement(
  subscription?: SubscriptionLike | null
): NormalizedManagement | null {
  const normalized = normalizeManagement(subscription?.management);
  if (normalized) {
    return normalized;
  }

  const lifecycleStatus = getNormalizedLifecycleStatus(subscription);
  if (getEntitlementProvider(subscription) !== 'apple' || !lifecycleStatus) {
    return null;
  }

  return {
    provider: 'apple',
    canManage: APPLE_MANAGEABLE_LIFECYCLE_STATUSES.has(lifecycleStatus),
    label: 'Manage on Apple',
  };
}

export function getAppleLifecycleNotice(
  subscription?: SubscriptionLike | null
): {
  title: string;
  body: string;
} | null {
  if (getEntitlementProvider(subscription) !== 'apple') {
    return null;
  }

  const lifecycleStatus = getNormalizedLifecycleStatus(subscription);
  const graceEndsAt = getFiniteTimestamp(
    subscription?.gracePeriodEndsAt ?? subscription?.grace_period_ends_at
  );
  const pausedUntil = getFiniteTimestamp(subscription?.pausedUntil ?? subscription?.paused_until);
  const endedAt =
    getFiniteTimestamp(subscription?.endedAt ?? subscription?.ended_at) ??
    getEntitlementPeriodEnd(subscription);

  switch (lifecycleStatus) {
    case 'ACTIVE_GRACE':
      return {
        title: 'Billing issue in Apple',
        body: graceEndsAt
          ? `Apple is retrying your renewal. Premium access stays on until ${new Date(graceEndsAt).toLocaleDateString()}.`
          : 'Apple is retrying your renewal. Premium access stays on temporarily while Apple resolves billing.',
      };
    case 'BILLING_RETRY':
      return {
        title: 'Renewal needs attention',
        body: 'Apple could not renew this subscription. Premium access is locked until billing is resolved in Apple subscription settings.',
      };
    case 'PAUSED':
      return {
        title: 'Subscription paused',
        body: pausedUntil
          ? `This Apple subscription is paused. Access should resume after ${new Date(pausedUntil).toLocaleDateString()} once Apple restarts billing.`
          : 'This Apple subscription is paused. Use Apple subscription settings to review the current pause state.',
      };
    case 'ON_HOLD':
      return {
        title: 'Subscription on hold',
        body: 'Apple placed this subscription on hold. Update billing in Apple subscription settings to restore access.',
      };
    case 'EXPIRED':
      return {
        title: 'Subscription expired',
        body: endedAt
          ? `This Apple subscription ended on ${new Date(endedAt).toLocaleDateString()}.`
          : 'This Apple subscription has ended.',
      };
    case 'REVOKED':
      return {
        title: 'Subscription revoked',
        body: endedAt
          ? `Apple revoked this subscription on ${new Date(endedAt).toLocaleDateString()}.`
          : 'Apple revoked this subscription.',
      };
    case 'REFUNDED':
      return {
        title: 'Subscription refunded',
        body: endedAt
          ? `Apple refunded this subscription on ${new Date(endedAt).toLocaleDateString()}.`
          : 'Apple refunded this subscription.',
      };
    default:
      return null;
  }
}

export function getEntitlementStatusLabel(subscription?: SubscriptionLike | null): string {
  const lifecycleStatus = getNormalizedLifecycleStatus(subscription);
  if (lifecycleStatus === 'ACTIVE_RENEWING') {
    return 'Active';
  }
  if (lifecycleStatus === 'ACTIVE_CANCELLED') {
    return 'Cancels soon';
  }
  if (lifecycleStatus === 'ACTIVE_GRACE') {
    return 'Billing issue';
  }
  if (lifecycleStatus === 'BILLING_RETRY' || lifecycleStatus === 'ON_HOLD') {
    return 'Payment issue';
  }
  if (lifecycleStatus === 'PAUSED') {
    return 'Paused';
  }
  if (lifecycleStatus === 'EXPIRED') {
    return 'Expired';
  }
  if (lifecycleStatus === 'REVOKED' || lifecycleStatus === 'REFUNDED') {
    return 'Ended';
  }

  if (!hasPaidEntitlement(subscription)) {
    return hasVisibleAppleEntitlementState(subscription)
      ? 'Subscription updated'
      : 'Subscription required';
  }

  if (isEntitlementEndingSoon(subscription)) {
    return 'Cancelling at period end';
  }

  const uiState = String(subscription?.ui_state ?? subscription?.uiState ?? '').toLowerCase();
  if (uiState === 'pending_activation') {
    return 'Activating';
  }

  const status = String(subscription?.status ?? '').trim().toLowerCase();
  if (status === 'active' || status === 'trialing') {
    return TITLE_CASE(status);
  }

  if (!status) {
    return 'Active';
  }

  return TITLE_CASE(status.replace(/_/g, ' '));
}
