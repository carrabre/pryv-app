/**
 * Stripe Subscription Hook
 * Manages Stripe subscription status and provides checkout/portal actions
 * Replaces the previous polling-based implementation with Stripe-powered subscriptions
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  openStripeCheckout,
  type SubscriptionStatus,
  type CreateCheckoutParams,
} from '@/services/stripeService';
import {
  createStripePortalSession,
  fetchSubscriptionStatus,
  fetchStripeCatalog,
  type FetchSubscriptionStatusOptions,
  type SubscriptionStatusResponse,
} from '@/subscriptions/api';
import {
  APPLE_IAP_ENABLED,
  STRIPE_CHECKOUT_ENABLED,
  STRIPE_PORTAL_RETURN_URL,
  getExistingSubscriptionMessage,
  isExistingSubscriptionErrorMessage,
  resolveSubscriptionPurchasePlatform,
  type SubscriptionProduct,
} from '@/subscriptions/constants';
import {
  mapEntitlementToSubscriptionStatus,
} from '@/subscriptions/normalize';
import type { AppleIapDebugState } from '@/subscriptions/appleIapDebug';

const APP_SCHEME = process.env.EXPO_PUBLIC_APP_SCHEME || 'pryvapp';

type ServerEntitlementPayload =
  | SubscriptionStatusResponse
  | null;

const defaultStatus: SubscriptionStatus = {
  hasSubscription: false,
  tier: 'free',
  isActive: false,
  usdLeftInPeriod: 0,
  usdSpentInPeriod: 0,
  maxUsdSpent: 0,
  updatedAt: undefined,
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
  appleIapDebugLabel?: string | null;
  appleIapDebugState?: AppleIapDebugState | null;
  provider: 'stripe' | 'apple' | 'unknown';
  productCatalog: readonly SubscriptionProduct[];
  catalogLoading?: boolean;
  
  // Legacy compatibility (for existing code)
  status: SubscriptionStatus;
  isLoading: boolean;
  
  // Actions
  subscribe: (params?: { priceId?: string; tier?: 'basic' | 'pro' }) => Promise<'success' | 'pending' | 'cancelled' | 'error'>;
  manageSubscription: () => Promise<void>;
  refresh: (options?: FetchSubscriptionStatusOptions) => Promise<void>;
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
  const purchasePlatform = resolveSubscriptionPurchasePlatform({
    appleIapEnabled: APPLE_IAP_ENABLED,
    platformOs: Platform.OS,
    stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
  });
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [productCatalog, setProductCatalog] = useState<SubscriptionProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [pendingActivation, setPendingActivation] = useState(false);
  
  // Track if a request is in flight to prevent duplicates
  const requestInFlightRef = useRef(false);
  const lastWalletRef = useRef<string | undefined>(undefined);
  const activationInFlight = useRef(false);
  const lastHandledUrlRef = useRef<string | null>(null);

  const fetchBestServerEntitlement = useCallback(async (
    options: FetchSubscriptionStatusOptions = {}
  ): Promise<ServerEntitlementPayload> => {
    if (!enabled || !userId || !walletAddress || !signMessage) {
      return null;
    }
    return fetchSubscriptionStatus(userId, walletAddress, signMessage, options);
  }, [enabled, signMessage, userId, walletAddress]);

  const pollForActivatedSubscription = useCallback(async () => {
    if (!enabled || !walletAddress || !signMessage) {
      return false;
    }

    if (activationInFlight.current) return false;
    activationInFlight.current = true;
    const delaysMs = [2000, 4000, 8000, 16000];
    setPendingActivation(true);
    setChecking(true);
    setError(null);

    try {
      for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
        const entitlement = await fetchBestServerEntitlement({ live: true });
        const status = mapEntitlementToSubscriptionStatus(entitlement);
        setSubscription(status);

        if (status.hasSubscription) {
          setPendingActivation(false);
          return true;
        }

        if (attempt < delaysMs.length) {
          await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
        }
      }

      return false;
    } catch (err: any) {
      setError(err?.message || 'Failed to confirm subscription activation');
      return false;
    } finally {
      activationInFlight.current = false;
      setPendingActivation(false);
      setChecking(false);
    }
  }, [enabled, fetchBestServerEntitlement, signMessage, walletAddress]);

  // Check subscription status with deduplication
  const checkSubscription = useCallback(async (
    options: FetchSubscriptionStatusOptions = {}
  ) => {
    if (!enabled || !walletAddress || !signMessage) {
      return;
    }

    // Prevent duplicate concurrent requests
    if (requestInFlightRef.current) {
      return;
    }

    requestInFlightRef.current = true;
    setChecking(true);
    setError(null);

    try {
      const entitlement = await fetchBestServerEntitlement(options);
      const status = mapEntitlementToSubscriptionStatus(entitlement);

      setSubscription(status);
      setPendingActivation(false);
    } catch (err: any) {
      setError(err.message || 'Failed to check subscription');
      setSubscription(null);
    } finally {
      setChecking(false);
      requestInFlightRef.current = false;
    }
  }, [enabled, fetchBestServerEntitlement, signMessage, walletAddress]);

  // Fetch prices separately so a slow catalog cannot block existing paid access.
  useEffect(() => {
    if (!enabled || purchasePlatform !== 'stripe' || !subscription || subscription.hasSubscription) {
      setCatalogLoading(false);
      setProductCatalog([]);
      return;
    }
    if (pendingActivation) return;
    let current = true;
    setCatalogLoading(true);
    fetchStripeCatalog().catch(() => []).then((products) => {
      if (current) {
        setProductCatalog(products);
        setCatalogLoading(false);
      }
    });
    return () => { current = false; };
  }, [enabled, pendingActivation, purchasePlatform, subscription]);

  // Auto-check when wallet address is available or changes
  useEffect(() => {
    if (!enabled || !walletAddress || !signMessage) {
      return;
    }
    
    // Check if wallet address changed
    const walletChanged = walletAddress !== lastWalletRef.current;
    
    if (walletChanged) {
      lastWalletRef.current = walletAddress;
      checkSubscription();
    } else if (!subscription && !requestInFlightRef.current) {
      // Also fetch if we don't have subscription data yet (initial load)
      checkSubscription();
    }
  }, [checkSubscription, enabled, signMessage, subscription, walletAddress]); // Check when these change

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
    if (purchasePlatform !== 'stripe') {
      const message = 'Stripe checkout is disabled in this build.';
      setError(message);
      throw new Error(message);
    }

    if (!walletAddress || !signMessage) {
      throw new Error('Wallet not connected');
    }

    setLoading(true);
    setError(null);

    try {
      const localSubscriptionMessage = subscription?.hasSubscription
        ? getExistingSubscriptionMessage(subscription.provider)
        : null;

      if (localSubscriptionMessage) {
        setError(localSubscriptionMessage);
        throw new Error(localSubscriptionMessage);
      }

      try {
        const entitlement = await fetchBestServerEntitlement();
        const latestStatus = mapEntitlementToSubscriptionStatus(entitlement);

        setSubscription(latestStatus);

        if (latestStatus.hasSubscription) {
          const existingSubscriptionMessage = getExistingSubscriptionMessage(
            latestStatus.provider
          );
          setPendingActivation(false);
          setError(existingSubscriptionMessage);
          throw new Error(existingSubscriptionMessage);
        }
      } catch (preflightError: any) {
        if (isExistingSubscriptionErrorMessage(preflightError?.message)) {
          throw preflightError;
        }
      }

      
      const plan = productCatalog.find((product) => product.tier === params?.tier);
      if (!plan || (params?.priceId && params.priceId !== plan.productId)) {
        throw new Error('Plan pricing changed. Refresh and select a plan again.');
      }
      const checkoutParams: CreateCheckoutParams = {
        walletAddress,
        signMessage,
        tier: plan.tier,
        priceId: plan.productId,
      };

      lastHandledUrlRef.current = null;
      const result = await openStripeCheckout(checkoutParams);

      if (result === 'error') {
        throw new Error('Failed to open checkout');
      }


      if (result === 'pending' && !lastHandledUrlRef.current) {
        void pollForActivatedSubscription();
      }

      return result;
    } catch (err: any) {
      setError(err.message || 'Failed to subscribe');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [
    fetchBestServerEntitlement,
    pollForActivatedSubscription,
    productCatalog,
    purchasePlatform,
    signMessage,
    subscription,
    walletAddress,
  ]);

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
      const portalUrl = await createStripePortalSession({
        userId,
        walletAddress,
        signMessage,
        returnUrl: STRIPE_PORTAL_RETURN_URL,
      });
      await WebBrowser.openBrowserAsync(portalUrl, {
        dismissButtonStyle: 'close',
      });
      await checkSubscription({ live: true });
    } catch (err: any) {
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
    productId: subscription?.productId,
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
    willAutoRenew: subscription?.willAutoRenew,
    will_auto_renew: subscription?.will_auto_renew,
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
    appleIapDebugLabel: null,
    appleIapDebugState: null,
    provider: resolvedProvider,
    catalogLoading,
    productCatalog,
    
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
