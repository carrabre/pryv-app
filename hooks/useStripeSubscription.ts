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
  
  // Track if a request is in flight to prevent duplicates
  const requestInFlightRef = useRef(false);
  const lastWalletRef = useRef<string>();
  const lastHandledUrlRef = useRef<string | null>(null);

  useEffect(() => {
    console.log('🚀 [SUBSCRIPTION] Stripe hook init', {
      enabled,
      hasWalletAddress: Boolean(walletAddress),
      hasSignMessage: Boolean(signMessage),
      hasUserId: Boolean(userId),
    });
  }, [enabled, walletAddress, signMessage, userId]);

  // Check subscription status with deduplication
  const checkSubscription = useCallback(async () => {
    if (!enabled || !walletAddress || !signMessage) {
      console.log('⛔️ [SUBSCRIPTION] Skipping status check (missing auth)', {
        enabled,
        hasWalletAddress: Boolean(walletAddress),
        hasSignMessage: Boolean(signMessage),
      });
      setSubscription(null);
      return;
    }

    // Prevent duplicate concurrent requests
    if (requestInFlightRef.current) {
      console.log('⏭️ [SUBSCRIPTION] Skipping duplicate request');
      return;
    }

    requestInFlightRef.current = true;
    setChecking(true);
    setError(null);

    try {
      console.log('📊 [SUBSCRIPTION] Checking subscription status');
      const status = await getSubscriptionStatus(walletAddress, signMessage);
      
      console.log('✅ [SUBSCRIPTION] Status retrieved:', status);
      setSubscription(status);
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
      console.log('🔄 [SUBSCRIPTION] Wallet changed, checking status');
      lastWalletRef.current = walletAddress;
      checkSubscription();
    } else if (!subscription && !requestInFlightRef.current) {
      // Also fetch if we don't have subscription data yet (initial load)
      console.log('🔄 [SUBSCRIPTION] Initial load, checking status');
      checkSubscription();
    }
  }, [walletAddress, enabled, subscription]); // Check when these change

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
        checkSubscription();
        WebBrowser.dismissBrowser();
      } else if (url.includes('cancelled=true')) {
        lastHandledUrlRef.current = url;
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
  }, [enabled, walletAddress, checkSubscription]);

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

      // Refresh subscription status after checkout
      // Wait a bit for webhook to process
      setTimeout(() => {
        console.log('🔄 [SUBSCRIPTION] Refreshing status after checkout');
        if (signMessage) {
          checkSubscription();
        }
      }, 2000);

      return result;
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION] Error subscribing:', err);
      setError(err.message || 'Failed to subscribe');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [walletAddress, checkSubscription]);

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
