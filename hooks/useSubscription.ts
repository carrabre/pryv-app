import { Platform } from 'react-native';
import { useEffect, useRef } from 'react';
import { useAppleIapSubscription } from './useAppleIapSubscription';
import {
  useStripeSubscription,
  type UseSubscriptionOptions,
  type UseSubscriptionReturn,
} from './useStripeSubscription';

const APPLE_IAP_ENABLED =
  process.env.EXPO_PUBLIC_APPLE_IAP_ENABLED !== 'false';

export function useSubscription(
  options: UseSubscriptionOptions = {}
): UseSubscriptionReturn {
  const { userId, walletAddress, signMessage, enabled = true } = options;
  const prefersApple = Boolean(
    APPLE_IAP_ENABLED &&
      Platform.OS === 'ios' &&
      userId &&
      walletAddress &&
      signMessage
  );

  const lastInitLogKeyRef = useRef<string>('');
  useEffect(() => {
    const nextKey = [
      String(enabled),
      String(prefersApple),
      String(Boolean(userId)),
      Platform.OS,
      String(APPLE_IAP_ENABLED),
    ].join('|');
    if (lastInitLogKeyRef.current === nextKey) {
      return;
    }
    lastInitLogKeyRef.current = nextKey;
    console.log('🚀 [SUBSCRIPTION] Hook state', {
      enabled,
      prefersApple,
      hasUserId: Boolean(userId),
      hasWalletAddress: Boolean(walletAddress),
      hasSignMessage: Boolean(signMessage),
      platform: Platform.OS,
      appleIapEnabled: APPLE_IAP_ENABLED,
    });
  }, [enabled, prefersApple, signMessage, userId, walletAddress]);

  const apple = useAppleIapSubscription({
    ...options,
    enabled: prefersApple && enabled,
  });

  const stripe = useStripeSubscription({
    ...options,
    enabled: !prefersApple && enabled,
  });

  return prefersApple ? apple : stripe;
}

export type {
  UseSubscriptionOptions,
  UseSubscriptionReturn,
} from './useStripeSubscription';
export type { SubscriptionStatus } from '@/services/stripeService';
