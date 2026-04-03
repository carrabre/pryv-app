import { useAppleIapSubscription } from './useAppleIapSubscription';
import {
  useStripeSubscription,
  type UseSubscriptionOptions,
  type UseSubscriptionReturn,
} from './useStripeSubscription';
import {
  isIos,
} from '@/subscriptions/constants';

export function useSubscription(
  options: UseSubscriptionOptions = {}
): UseSubscriptionReturn {
  const { enabled = true } = options;
  const usesAppleHook = isIos;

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
  UseSubscriptionOptions,
  UseSubscriptionReturn,
} from './useStripeSubscription';
export type { SubscriptionStatus } from '@/services/stripeService';
