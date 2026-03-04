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
  type CreateCheckoutParams
} from '@/services/stripeService';

const APP_SCHEME = process.env.EXPO_PUBLIC_APP_SCHEME || 'pryvapp';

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
  const lastWalletRef = useRef<string>();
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
        const status = await getSubscriptionStatus(walletAddress, signMessage);
        setSubscription(status);

        if (status?.hasSubscription) {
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
  }, [enabled, signMessage, walletAddress]);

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
      setSubscription(null);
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
      const status = await getSubscriptionStatus(walletAddress, signMessage);
      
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
  }, [walletAddress, enabled]); // Removed signMessage from dependencies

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
  }, [checkSubscription, enabled, logWhenChanged, subscription, walletAddress]); // Check when these change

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
  }, [walletAddress, pollForActivatedSubscription]);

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
        if (signMessage) {
          checkSubscription();
        }
      }, 2000);
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION] Error managing subscription:', err);
      setError(err.message || 'Failed to open customer portal');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [walletAddress, userId, checkSubscription]);

  // Create legacy-compatible status object (always include cancellation metadata)
  const legacyStatus: SubscriptionStatus = {
    hasSubscription: subscription?.hasSubscription ?? false,
    status: subscription?.status,
    periodEnd: subscription?.periodEnd,
    tier: subscription?.tier ?? 'free',
    priceId: subscription?.priceId,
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
    ui_state: pendingActivation ? 'pending_activation' : subscription?.ui_state,
    has_pending_update: pendingActivation,
  };

  return {
    // State
    subscription,
    isSubscribed: subscription?.hasSubscription || false,
    loading,
    checking,
    error,
    provider: 'stripe',
    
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
