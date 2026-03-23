import { Platform } from 'react-native';
import { useEffect, useRef } from 'react';
import { useAppleIapSubscription } from './useAppleIapSubscription';
import {
  useStripeSubscription,
  type UseSubscriptionOptions,
  type UseSubscriptionReturn,
} from './useStripeSubscription';
import {
  APPLE_IAP_ENABLED,
  STRIPE_CHECKOUT_ENABLED,
  isIos,
} from '@/subscriptions/constants';

export function useSubscription(
  options: UseSubscriptionOptions = {}
): UseSubscriptionReturn {
  const { userId, walletAddress, signMessage, enabled = true } = options;
  const usesAppleHook = isIos;

  const lastInitLogKeyRef = useRef<string>('');
  useEffect(() => {
    const nextKey = [
      String(enabled),
      String(usesAppleHook),
      String(Boolean(userId)),
      Platform.OS,
      String(APPLE_IAP_ENABLED),
      String(STRIPE_CHECKOUT_ENABLED),
    ].join('|');
    if (lastInitLogKeyRef.current === nextKey) {
      return;
    }
    lastInitLogKeyRef.current = nextKey;
    console.log('🚀 [SUBSCRIPTION] Hook state', {
      enabled,
      usesAppleHook,
      hasUserId: Boolean(userId),
      hasWalletAddress: Boolean(walletAddress),
      hasSignMessage: Boolean(signMessage),
      platform: Platform.OS,
      appleIapEnabled: APPLE_IAP_ENABLED,
      stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
    });
  }, [enabled, signMessage, userId, usesAppleHook, walletAddress]);

  const apple = useAppleIapSubscription({
    ...options,
    enabled: usesAppleHook && enabled,
  });

  const stripe = useStripeSubscription({
    ...options,
    enabled: !usesAppleHook && enabled,
  });

  return usesAppleHook ? apple : stripe;
}

export type {
  SubscriptionDiagnosticEntry,
  SubscriptionDiagnostics,
  SubscriptionDiagnosticValue,
  UseSubscriptionOptions,
  UseSubscriptionReturn,
} from './useStripeSubscription';
export type { SubscriptionStatus } from '@/services/stripeService';
