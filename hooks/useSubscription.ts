import { Platform } from 'react-native';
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
  const { userId, enabled = true } = options;
  const prefersApple = Boolean(
    APPLE_IAP_ENABLED && Platform.OS === 'ios' && userId
  );

  console.log('🚀 [SUBSCRIPTION] Hook init', {
    enabled,
    prefersApple,
    hasUserId: Boolean(userId),
    platform: Platform.OS,
    appleIapEnabled: APPLE_IAP_ENABLED,
  });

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
