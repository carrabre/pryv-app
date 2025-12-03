import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import {
  deepLinkToSubscriptions,
  endConnection,
  finishTransaction,
  getAvailablePurchases,
  getSubscriptions,
  getTransactionJwsIOS,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestSubscription,
  type PurchaseError,
  type SubscriptionPurchase,
} from 'react-native-iap';
import type { SubscriptionStatus } from '@/services/stripeService';
import { TIER_TO_PRODUCT_ID, isIos } from '@/subscriptions/constants';
import {
  fetchSubscriptionStatus,
  getOrCreateAppAccountToken,
  type SubscriptionStatusResponse,
  verifyApplePurchase,
} from '@/subscriptions/api';
import type {
  UseSubscriptionOptions,
  UseSubscriptionReturn,
} from './useStripeSubscription';

const defaultStatus: SubscriptionStatus = {
  hasSubscription: false,
  tier: 'free',
  isActive: false,
  usdLeftInPeriod: 0,
  usdSpentInPeriod: 0,
  maxUsdSpent: 0,
};

const fallbackManageUrl =
  'https://apps.apple.com/account/subscriptions?itscg=0176&itsct=apps_subs_manage';

const mapEntitlementToSubscriptionStatus = (
  entitlement?: SubscriptionStatusResponse | null
): SubscriptionStatus => {
  if (!entitlement) {
    return defaultStatus;
  }

  const periodEnd =
    entitlement.current_period_end ??
    entitlement.expires_at ??
    entitlement.current_period_start;

  return {
    hasSubscription: entitlement.has_subscription ?? false,
    status: (entitlement.status as SubscriptionStatus['status']) ?? undefined,
    periodEnd,
    tier: (entitlement.tier as SubscriptionStatus['tier']) ?? 'free',
    priceId: entitlement.plan_id,
    isActive:
      entitlement.status === 'active' ||
      entitlement.status === 'trialing' ||
      Boolean(entitlement.has_subscription),
    usdLeftInPeriod: 0,
    usdSpentInPeriod: 0,
    maxUsdSpent: 0,
    cancelAtPeriodEnd: entitlement.cancel_at_period_end ?? undefined,
    cancelAt: entitlement.cancel_at ?? undefined,
    canceledAt: undefined,
  };
};

export function useAppleIapSubscription({
  userId,
  enabled = true,
}: UseSubscriptionOptions = {}): UseSubscriptionReturn {
  const shouldEnable = enabled && isIos && Boolean(userId);
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appAccountToken, setAppAccountToken] = useState<string | null>(null);
  const purchaseProcessingRef = useRef(false);

  useEffect(() => {
    if (!shouldEnable || !userId) {
      setAppAccountToken(null);
      return;
    }
    let cancelled = false;
    getOrCreateAppAccountToken(userId)
      .then((token) => {
        if (!cancelled) {
          setAppAccountToken(token);
        }
      })
      .catch((err) => {
        console.error('[IAP] Failed to load appAccountToken', err);
      });
    return () => {
      cancelled = true;
    };
  }, [shouldEnable, userId]);

  const refresh = useCallback(async () => {
    if (!shouldEnable || !userId) {
      setSubscription(null);
      return;
    }

    setChecking(true);
    try {
      const entitlement = await fetchSubscriptionStatus(userId);
      setSubscription(mapEntitlementToSubscriptionStatus(entitlement));
      setError(null);
    } catch (err: any) {
      console.error('[IAP] Failed to fetch subscription status', err);
      setError(err?.message || 'Unable to load subscription status');
    } finally {
      setChecking(false);
    }
  }, [shouldEnable, userId]);

  useEffect(() => {
    if (!shouldEnable) {
      return;
    }

    let mounted = true;

    const connect = async () => {
      try {
        await initConnection();
        await getSubscriptions(Object.values(TIER_TO_PRODUCT_ID));
        refresh();
      } catch (err) {
        console.error('[IAP] Failed to initialize StoreKit', err);
        setError('Failed to connect to App Store');
      }
    };

    connect();

    return () => {
      mounted = false;
      endConnection().catch(() => undefined);
    };
  }, [shouldEnable, refresh]);

  const handlePurchaseVerification = useCallback(
    async (purchase: SubscriptionPurchase) => {
      if (!shouldEnable || !userId || purchaseProcessingRef.current) {
        return;
      }

      purchaseProcessingRef.current = true;
      setLoading(true);

      try {
        const token =
          appAccountToken || (await getOrCreateAppAccountToken(userId));
        const jws = await getTransactionJwsIOS({
          sku: purchase.productId,
          transactionId: purchase.transactionId,
        });

        const entitlement = await verifyApplePurchase({
          userId,
          signedTransaction: jws,
          productId: purchase.productId,
          appAccountToken: token,
        });

        setSubscription(mapEntitlementToSubscriptionStatus(entitlement));
        setError(null);
        await finishTransaction({ purchase, isConsumable: false });
      } catch (err: any) {
        console.error('[IAP] Failed to verify purchase', err);
        setError(err?.message || 'Purchase verification failed');
        Alert.alert('Purchase Error', err?.message || 'Verification failed');
      } finally {
        purchaseProcessingRef.current = false;
        setLoading(false);
      }
    },
    [shouldEnable, userId, appAccountToken]
  );

  useEffect(() => {
    if (!shouldEnable) {
      return;
    }

    const purchaseSub = purchaseUpdatedListener(async (purchase) => {
      await handlePurchaseVerification(purchase);
    });

    const errorSub = purchaseErrorListener((err: PurchaseError) => {
      console.error('[IAP] Purchase error', err);
      if (err.code !== 'E_USER_CANCELLED') {
        setError(err.message);
      }
    });

    return () => {
      purchaseSub.remove();
      errorSub.remove();
    };
  }, [shouldEnable, handlePurchaseVerification]);

  const subscribe = useCallback<
    UseSubscriptionReturn['subscribe']
  >(
    async (params) => {
      if (!shouldEnable || !userId) {
        throw new Error('Apple subscriptions not available');
      }

      const tier = params?.tier ?? 'basic';
      const productId = TIER_TO_PRODUCT_ID[tier];
      if (!productId) {
        throw new Error('Unknown subscription tier');
      }

      const token =
        appAccountToken || (await getOrCreateAppAccountToken(userId));

      setLoading(true);
      setError(null);

      try {
        await requestSubscription({
          sku: productId,
          appAccountToken: token,
          andDangerouslyFinishTransactionAutomaticallyIOS: false,
        });
        return 'success';
      } catch (err: any) {
        console.error('[IAP] Failed to start purchase', err);
        setError(err?.message || 'Unable to start purchase');
        if (err?.code === 'E_USER_CANCELLED') {
          return 'cancelled';
        }
        return 'error';
      } finally {
        setLoading(false);
      }
    },
    [shouldEnable, userId, appAccountToken]
  );

  const manageSubscription = useCallback(async () => {
    if (!shouldEnable) {
      throw new Error('Apple subscriptions not available');
    }

    try {
      await deepLinkToSubscriptions();
    } catch (err) {
      console.warn('[IAP] Failed to deep link to subscriptions, using fallback');
      await Linking.openURL(fallbackManageUrl);
    }
  }, [shouldEnable]);

  const restorePurchases = useCallback(async () => {
    if (!shouldEnable || !userId) {
      throw new Error('Apple subscriptions not available');
    }

    setLoading(true);
    setError(null);

    try {
      const purchases = await getAvailablePurchases();
      const matching = purchases.filter((purchase) =>
        Object.values(TIER_TO_PRODUCT_ID).includes(purchase.productId)
      );

      if (!matching.length) {
        await refresh();
        return;
      }

      await Promise.all(
        matching.map((purchase) =>
          handlePurchaseVerification(purchase as SubscriptionPurchase)
        )
      );
    } catch (err: any) {
      console.error('[IAP] Failed to restore purchases', err);
      setError(err?.message || 'Restore failed');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [shouldEnable, userId, refresh, handlePurchaseVerification]);

  const legacyStatus: SubscriptionStatus = useMemo(() => {
    if (!subscription) return defaultStatus;

    return {
      ...defaultStatus,
      ...subscription,
      hasSubscription: subscription.hasSubscription ?? false,
      tier: subscription.tier ?? 'free',
      status: subscription.status,
      periodEnd: subscription.periodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      cancelAt: subscription.cancelAt,
      canceledAt: subscription.canceledAt,
    };
  }, [subscription]);

  if (!shouldEnable) {
    return {
      subscription: null,
      isSubscribed: false,
      loading: false,
      checking: false,
      error: null,
      provider: 'apple',
      status: defaultStatus,
      isLoading: false,
      subscribe: async () => 'error',
      manageSubscription: async () => undefined,
      refresh: async () => undefined,
      restorePurchases: async () => undefined,
    };
  }

  return {
    subscription,
    isSubscribed: subscription?.hasSubscription ?? false,
    loading,
    checking,
    error,
    provider: 'apple',
    status: legacyStatus,
    isLoading: loading || checking,
    subscribe,
    manageSubscription,
    refresh,
    restorePurchases,
  };
}

