type SubscriptionLike = {
  hasSubscription?: boolean;
  has_subscription?: boolean;
  provider?: string | null;
  tier?: string | null;
  status?: string | null;
  ui_state?: string | null;
  uiState?: string | null;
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
};

const TITLE_CASE = (value?: string | null) =>
  value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : '';

export function hasPaidEntitlement(subscription?: SubscriptionLike | null): boolean {
  if (!subscription) {
    return false;
  }

  return Boolean(subscription.hasSubscription ?? subscription.has_subscription);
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

export function isEntitlementEndingSoon(subscription?: SubscriptionLike | null): boolean {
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
  const candidate = subscription?.cancelAt ?? subscription?.cancel_at;

  return typeof candidate === 'number' && Number.isFinite(candidate)
    ? candidate
    : undefined;
}

export function getEntitlementRenewalDetails(
  subscription?: SubscriptionLike | null
): {
  primaryLabel: 'Renews' | 'Access until' | null;
  primaryTimestamp?: number;
  cancellationTimestamp?: number;
} {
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
    primaryLabel: periodEnd ? 'Renews' : null,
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

  if (!hasPaidEntitlement(subscription) || !isEntitlementEndingSoon(subscription)) {
    return null;
  }

  return {
    title: 'Apple cancellation confirmed',
    accessUntilTimestamp: getEntitlementRenewalDetails(subscription).primaryTimestamp,
  };
}

export function getEntitlementStatusLabel(subscription?: SubscriptionLike | null): string {
  if (!hasPaidEntitlement(subscription)) {
    return 'Subscription required';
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
