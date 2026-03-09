/**
 * Stripe Subscription Hook
 * Manages Stripe subscription status and provides checkout/portal actions
 * Replaces the previous polling-based implementation with Stripe-powered subscriptions
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { Alert, Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  getSubscriptionStatus,
  openStripeCheckout,
  openCustomerPortal,
  type SubscriptionStatus,
  type CreateCheckoutParams,
} from '@/services/stripeService';
import {
  fetchSubscriptionStatus,
  type SubscriptionStatusResponse,
} from '@/subscriptions/api';

const APP_SCHEME = process.env.EXPO_PUBLIC_APP_SCHEME || 'pryvapp';

type ServerEntitlementPayload =
  | SubscriptionStatusResponse
  | SubscriptionStatus
  | null;
type EntitlementFields = SubscriptionStatusResponse & SubscriptionStatus;

const defaultStatus: SubscriptionStatus = {
  hasSubscription: false,
  tier: 'free',
  isActive: false,
  usdLeftInPeriod: 0,
  usdSpentInPeriod: 0,
  maxUsdSpent: 0,
  updatedAt: undefined,
};

const getEntitlementHasSubscription = (
  entitlement?: ServerEntitlementPayload
): boolean => {
  if (!entitlement) {
    return false;
  }

  const normalized = entitlement as EntitlementFields;
  return Boolean(normalized.has_subscription ?? normalized.hasSubscription);
};

const getEntitlementUpdatedAt = (
  entitlement?: ServerEntitlementPayload
): number | null => {
  if (!entitlement) {
    return null;
  }

  const normalized = entitlement as EntitlementFields;
  const candidate = normalized.updated_at ?? normalized.updatedAt;
  return typeof candidate === 'number' && Number.isFinite(candidate)
    ? candidate
    : null;
};

const isEntitlementActive = (
  entitlement?: ServerEntitlementPayload
): boolean => {
  if (!entitlement) {
    return false;
  }

  const normalized = entitlement as EntitlementFields;
  const status = String(normalized.status ?? '').toLowerCase();
  return (
    normalized.isActive === true ||
    status === 'active' ||
    status === 'trialing' ||
    getEntitlementHasSubscription(entitlement)
  );
};

const mapEntitlementToSubscriptionStatus = (
  entitlement?: ServerEntitlementPayload
): SubscriptionStatus => {
  if (!entitlement) {
    return defaultStatus;
  }

  const normalized = entitlement as EntitlementFields;
  const hasSubscription = getEntitlementHasSubscription(entitlement);
  const periodEnd =
    normalized.current_period_end ??
    normalized.currentPeriodEnd ??
    normalized.periodEnd ??
    normalized.expires_at ??
    normalized.expiresAt;
  const cancelAtPeriodEnd =
    normalized.cancel_at_period_end ?? normalized.cancelAtPeriodEnd;
  const cancelAt = normalized.cancel_at ?? normalized.cancelAt ?? undefined;
  const canceledAt =
    normalized.canceled_at ?? normalized.canceledAt ?? undefined;
  const updatedAt = getEntitlementUpdatedAt(entitlement) ?? undefined;
  const uiState = normalized.ui_state ?? normalized.uiState;
  const hasPendingUpdate =
    normalized.has_pending_update ?? normalized.hasPendingUpdate;
  const priceId = normalized.plan_id ?? normalized.planId ?? normalized.priceId;

  return {
    hasSubscription,
    provider: normalized.provider as SubscriptionStatus['provider'],
    status: normalized.status as SubscriptionStatus['status'],
    periodEnd,
    currentPeriodEnd:
      normalized.current_period_end ?? normalized.currentPeriodEnd ?? periodEnd,
    currentPeriodStart:
      normalized.current_period_start ?? normalized.currentPeriodStart ?? undefined,
    expiresAt:
      normalized.expires_at ?? normalized.expiresAt ?? periodEnd,
    updatedAt,
    tier: (normalized.tier as SubscriptionStatus['tier']) ?? 'free',
    priceId,
    planId: normalized.plan_id ?? normalized.planId ?? normalized.priceId,
    subscriptionId:
      normalized.subscription_id ?? normalized.subscriptionId ?? undefined,
    isActive:
      normalized.isActive === true ||
      normalized.status === 'active' ||
      normalized.status === 'trialing' ||
      hasSubscription,
    usdLeftInPeriod: normalized.usdLeftInPeriod ?? 0,
    usdSpentInPeriod: normalized.usdSpentInPeriod ?? 0,
    maxUsdSpent: normalized.maxUsdSpent ?? 0,
    cancelAtPeriodEnd,
    cancelAt,
    canceledAt,
    cancel_at_period_end: cancelAtPeriodEnd,
    cancel_at: cancelAt,
    canceled_at: canceledAt,
    ui_state: uiState,
    uiState: uiState,
    has_pending_update: hasPendingUpdate,
  };
};

export interface UseSubscriptionOptions {
  walletAddress?: string;
  signMessage?: (message: string) => Promise<string>;
  userId?: string;
  enabled?: boolean;
}

export interface UseSubscriptionReturn {
  // State
  subscription: SubscriptionStatus | null;
  isSubscribed: boolean;
  loading: boolean;
  checking: boolean;
  error: string | null;
  provider: 'stripe' | 'apple' | 'unknown';
  
  // Legacy compatibility (for existing code)
  status: SubscriptionStatus;
  isLoading: boolean;
  
  // Actions
  subscribe: (params?: { priceId?: string; tier?: 'basic' | 'pro' }) => Promise<'success' | 'cancelled' | 'error'>;
  manageSubscription: () => Promise<void>;
  refresh: () => Promise<void>;
  restorePurchases?: () => Promise<void>;
}

/**
 * Hook for managing Stripe subscriptions
 * 
 * @param options.walletAddress - User's wallet address
 * @param options.signMessage - Function to sign messages with wallet
 * @param options.userId - User's hash identifier (64-character hex hash)
 * @param options.enabled - Whether to auto-fetch subscription status
 * @returns Subscription state and actions
 */
export function useStripeSubscription({
  walletAddress,
  signMessage,
  userId,
  enabled = true,
}: UseSubscriptionOptions = {}): UseSubscriptionReturn {
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [pendingActivation, setPendingActivation] = useState(false);
  
  // Track if a request is in flight to prevent duplicates
  const requestInFlightRef = useRef(false);
  const lastWalletRef = useRef<string | undefined>(undefined);
  const lastHandledUrlRef = useRef<string | null>(null);
  const lastLogKeyRef = useRef<Record<string, string>>({});

  const logWhenChanged = useCallback((key: string, message: string, payload?: Record<string, unknown>) => {
    const next = payload ? JSON.stringify(payload) : message;
    if (lastLogKeyRef.current[key] === next) {
      return;
    }
    lastLogKeyRef.current[key] = next;
    if (payload) {
      console.log(message, payload);
      return;
    }
    console.log(message);
  }, []);

  const fetchBestServerEntitlement = useCallback(async (): Promise<ServerEntitlementPayload> => {
    if (!enabled || !walletAddress || !signMessage) {
      return null;
    }

    let walletEntitlement: SubscriptionStatus | null = null;
    try {
      walletEntitlement = await getSubscriptionStatus(walletAddress, signMessage);
    } catch (walletError) {
      console.warn(
        '[SUBSCRIPTION] Wallet-based subscription status check failed, will try legacy endpoint',
        walletError
      );
    }

    if (isEntitlementActive(walletEntitlement)) {
      return walletEntitlement;
    }

    if (!userId) {
      return walletEntitlement;
    }

    try {
      const legacyEntitlement = await fetchSubscriptionStatus(
        userId,
        walletAddress,
        signMessage
      );

      if (isEntitlementActive(legacyEntitlement)) {
        return legacyEntitlement;
      }

      return legacyEntitlement ?? walletEntitlement;
    } catch (legacyError) {
      if (walletEntitlement) {
        console.warn(
          '[SUBSCRIPTION] Falling back to wallet-based entitlement after legacy status error',
          legacyError
        );
        return walletEntitlement;
      }
      throw legacyError;
    }
  }, [enabled, signMessage, userId, walletAddress]);

  const pollForActivatedSubscription = useCallback(async () => {
    if (!enabled || !walletAddress || !signMessage) {
      return false;
    }

    const delaysMs = [2000, 4000, 8000, 16000, 32000];
    setPendingActivation(true);
    setChecking(true);
    setError(null);

    try {
      for (let attempt = 0; attempt < delaysMs.length; attempt += 1) {
        const entitlement = await fetchBestServerEntitlement();
        const status = mapEntitlementToSubscriptionStatus(entitlement);
        setSubscription(status);

        if (status.hasSubscription) {
          setPendingActivation(false);
          return true;
        }

        if (attempt < delaysMs.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
        }
      }

      return false;
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION] Activation polling failed:', err);
      setError(err?.message || 'Failed to confirm subscription activation');
      return false;
    } finally {
      setChecking(false);
    }
  }, [enabled, fetchBestServerEntitlement, signMessage, walletAddress]);

  useEffect(() => {
    logWhenChanged('stripe.init', '🚀 [SUBSCRIPTION] Stripe hook state', {
      enabled,
      hasWalletAddress: Boolean(walletAddress),
      hasSignMessage: Boolean(signMessage),
      hasUserId: Boolean(userId),
    });
  }, [enabled, logWhenChanged, signMessage, userId, walletAddress]);

  // Check subscription status with deduplication
  const checkSubscription = useCallback(async () => {
    if (!enabled || !walletAddress || !signMessage) {
      logWhenChanged('stripe.skip_status', '⛔️ [SUBSCRIPTION] Skipping status check (missing auth)', {
        enabled,
        hasWalletAddress: Boolean(walletAddress),
        hasSignMessage: Boolean(signMessage),
      });
      return;
    }

    // Prevent duplicate concurrent requests
    if (requestInFlightRef.current) {
      logWhenChanged('stripe.duplicate_request', '⏭️ [SUBSCRIPTION] Skipping duplicate request');
      return;
    }

    requestInFlightRef.current = true;
    setChecking(true);
    setError(null);

    try {
      logWhenChanged('stripe.checking', '📊 [SUBSCRIPTION] Checking subscription status');
      const entitlement = await fetchBestServerEntitlement();
      const status = mapEntitlementToSubscriptionStatus(entitlement);

      logWhenChanged('stripe.status', '✅ [SUBSCRIPTION] Status retrieved:', status as any);
      setSubscription(status);
      setPendingActivation(false);
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION] Error checking subscription:', err);
      setError(err.message || 'Failed to check subscription');
      setSubscription(null);
    } finally {
      setChecking(false);
      requestInFlightRef.current = false;
    }
  }, [enabled, fetchBestServerEntitlement, logWhenChanged, signMessage, walletAddress]);

  // Auto-check when wallet address is available or changes
  useEffect(() => {
    if (!enabled || !walletAddress || !signMessage) {
      return;
    }
    
    // Check if wallet address changed
    const walletChanged = walletAddress !== lastWalletRef.current;
    
    if (walletChanged) {
      logWhenChanged('stripe.wallet_changed', '🔄 [SUBSCRIPTION] Wallet changed, checking status', {
        walletAddress,
      });
      lastWalletRef.current = walletAddress;
      checkSubscription();
    } else if (!subscription && !requestInFlightRef.current) {
      // Also fetch if we don't have subscription data yet (initial load)
      logWhenChanged('stripe.initial_load', '🔄 [SUBSCRIPTION] Initial load, checking status');
      checkSubscription();
    }
  }, [checkSubscription, enabled, logWhenChanged, signMessage, subscription, walletAddress]); // Check when these change

  // Handle deep links back into the app after checkout
  useEffect(() => {
    if (!enabled || !walletAddress) {
      return;
    }

    const handleUrl = ({ url }: { url: string }) => {
      if (lastHandledUrlRef.current === url) {
        return;
      }

      const successPrefixes = [`${APP_SCHEME}://close`, `${APP_SCHEME}://payment/success`];

      if (successPrefixes.some((prefix) => url.startsWith(prefix))) {
        lastHandledUrlRef.current = url;
        WebBrowser.dismissBrowser();
        void pollForActivatedSubscription();
      } else if (url.includes('cancelled=true')) {
        lastHandledUrlRef.current = url;
        setPendingActivation(false);
        WebBrowser.dismissBrowser();
        Alert.alert('Payment cancelled');
      }
    };

    const subscription = Linking.addEventListener('url', handleUrl);

    Linking.getInitialURL().then((initial) => {
      if (initial) {
        handleUrl({ url: initial });
      }
    });

    return () => subscription.remove();
  }, [enabled, walletAddress, pollForActivatedSubscription]);

  // Subscribe to a plan
  const subscribe = useCallback(async (
    params?: { priceId?: string; tier?: 'basic' | 'pro' }
  ) => {
    if (!walletAddress || !signMessage) {
      throw new Error('Wallet not connected');
    }

    setLoading(true);
    setError(null);

    try {
      console.log('💳 [SUBSCRIPTION] Opening Stripe checkout');
      
      const checkoutParams: CreateCheckoutParams = {
        walletAddress,
        signMessage,
        ...params,
      };

      const result = await openStripeCheckout(checkoutParams);

      if (result === 'error') {
        throw new Error('Failed to open checkout');
      }

      console.log('✅ [SUBSCRIPTION] Checkout result:', result);

      if (result === 'success') {
        void pollForActivatedSubscription();
      }

      return result;
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION] Error subscribing:', err);
      setError(err.message || 'Failed to subscribe');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [walletAddress, signMessage, pollForActivatedSubscription]);

  // Manage subscription (open customer portal)
  const manageSubscription = useCallback(async () => {
    if (!walletAddress || !signMessage) {
      throw new Error('Wallet not connected');
    }

    if (!userId) {
      throw new Error('User ID not available');
    }

    setLoading(true);
    setError(null);

    try {
      console.log('🔧 [SUBSCRIPTION] Opening customer portal');
      await openCustomerPortal(walletAddress, signMessage, userId);
      
      // Refresh subscription status after portal
      setTimeout(() => {
        console.log('🔄 [SUBSCRIPTION] Refreshing status after portal');
        checkSubscription();
      }, 2000);
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION] Error managing subscription:', err);
      setError(err.message || 'Failed to open customer portal');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [walletAddress, signMessage, userId, checkSubscription]);

  // Create legacy-compatible status object (always include cancellation metadata)
  const legacyStatus: SubscriptionStatus = {
    ...defaultStatus,
    ...subscription,
    hasSubscription: subscription?.hasSubscription ?? false,
    provider: subscription?.provider,
    status: subscription?.status,
    periodEnd: subscription?.periodEnd,
    currentPeriodEnd: subscription?.currentPeriodEnd,
    currentPeriodStart: subscription?.currentPeriodStart,
    expiresAt: subscription?.expiresAt,
    updatedAt: subscription?.updatedAt,
    tier: subscription?.tier ?? 'free',
    priceId: subscription?.priceId,
    planId: subscription?.planId,
    subscriptionId: subscription?.subscriptionId,
    isActive: subscription?.isActive ?? false,
    usdLeftInPeriod: subscription?.usdLeftInPeriod ?? 0,
    usdSpentInPeriod: subscription?.usdSpentInPeriod ?? 0,
    maxUsdSpent: subscription?.maxUsdSpent ?? 0,
    cancelAtPeriodEnd:
      subscription?.cancelAtPeriodEnd ??
      subscription?.cancel_at_period_end ??
      false,
    cancelAt: subscription?.cancelAt ?? subscription?.cancel_at,
    canceledAt: subscription?.canceledAt ?? subscription?.canceled_at,
    cancel_at_period_end:
      subscription?.cancelAtPeriodEnd ??
      subscription?.cancel_at_period_end ??
      false,
    cancel_at: subscription?.cancelAt ?? subscription?.cancel_at,
    canceled_at: subscription?.canceledAt ?? subscription?.canceled_at,
    ui_state: pendingActivation ? 'pending_activation' : subscription?.ui_state,
    uiState: pendingActivation ? 'pending_activation' : subscription?.uiState,
    has_pending_update:
      pendingActivation || subscription?.has_pending_update || false,
  };

  const normalizedProvider = (subscription?.provider ?? '').toLowerCase();
  const resolvedProvider =
    normalizedProvider === 'apple' || normalizedProvider === 'stripe'
      ? normalizedProvider
      : 'unknown';

  return {
    // State
    subscription,
    isSubscribed: subscription?.hasSubscription || false,
    loading,
    checking,
    error,
    provider: resolvedProvider,
    
    // Legacy compatibility
    status: legacyStatus,
    isLoading: checking || loading,
    
    // Actions
    subscribe,
    manageSubscription,
    refresh: checkSubscription,
  };
}

// Re-export the SubscriptionStatus type for convenience
export type { SubscriptionStatus } from '@/services/stripeService';
