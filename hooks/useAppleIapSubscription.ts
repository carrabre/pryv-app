import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import {
  deepLinkToSubscriptions,
  endConnection,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  getTransactionJwsIOS,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type PurchaseError,
  type SubscriptionPurchase,
} from 'react-native-iap';
import { openCustomerPortal, type SubscriptionStatus } from '@/services/stripeService';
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

type PurchaseResult = 'success' | 'cancelled' | 'error';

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
    provider: entitlement.provider as SubscriptionStatus['provider'],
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
  walletAddress,
  signMessage,
  enabled = true,
}: UseSubscriptionOptions = {}): UseSubscriptionReturn {
  const shouldEnable = enabled && isIos && Boolean(userId && walletAddress);
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appAccountToken, setAppAccountToken] = useState<string | null>(null);
  const purchaseProcessingRef = useRef(false);
  const pendingPurchaseRef = useRef<{
    resolve: (result: PurchaseResult) => void;
    timeoutId?: ReturnType<typeof setTimeout>;
  } | null>(null);

  const settlePendingPurchase = useCallback(
    (result: PurchaseResult) => {
      if (!pendingPurchaseRef.current) {
        return;
      }
      pendingPurchaseRef.current.resolve(result);
      if (pendingPurchaseRef.current.timeoutId) {
        clearTimeout(pendingPurchaseRef.current.timeoutId);
      }
      pendingPurchaseRef.current = null;
    },
    []
  );

  const waitForPurchaseResult = useCallback(() => {
    if (pendingPurchaseRef.current) {
      console.warn('[IAP] Previous purchase promise still pending, forcing error');
      settlePendingPurchase('error');
    }

    return new Promise<PurchaseResult>((resolve) => {
      const timeoutId = setTimeout(() => {
        if (pendingPurchaseRef.current?.resolve === resolve) {
          console.warn('[IAP] Purchase flow timed out without StoreKit response');
          pendingPurchaseRef.current = null;
          setError((prev) => prev ?? 'Purchase timed out. Please try again.');
          resolve('error');
        }
      }, 60000);

      pendingPurchaseRef.current = { resolve, timeoutId };
    });
  }, [settlePendingPurchase, setError]);

  useEffect(() => {
    return () => {
      if (pendingPurchaseRef.current?.timeoutId) {
        clearTimeout(pendingPurchaseRef.current.timeoutId);
      }
      pendingPurchaseRef.current = null;
    };
  }, []);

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
      console.log('[IAP] Refreshing subscription status', { userId, shouldEnable });
      const entitlement = await fetchSubscriptionStatus(userId);
      console.log('[IAP] Subscription status response', entitlement);
      setSubscription(mapEntitlementToSubscriptionStatus(entitlement));
      setError(null);
    } catch (err: any) {
      console.error('[IAP] Failed to fetch subscription status', err);
      setError(err?.message || 'Unable to load subscription status');
    } finally {
      setChecking(false);
    }
  }, [shouldEnable, userId]);

  const normalizedProvider = (subscription?.provider ?? '').toLowerCase();
  const hasStripeEntitlement = normalizedProvider === 'stripe';

  useEffect(() => {
    if (!shouldEnable) {
      setSubscription(null);
      setError(null);
    }
  }, [shouldEnable]);

  useEffect(() => {
    if (!shouldEnable) {
      return;
    }

    let mounted = true;

    const connect = async () => {
      try {
        console.log('[IAP] Initializing StoreKit connection…');
        await initConnection();
        const storeProducts = await fetchProducts({
          skus: Object.values(TIER_TO_PRODUCT_ID),
          type: 'subs',
        });
        console.log('[IAP] Fetched StoreKit products:', storeProducts);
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
      if (
        !shouldEnable ||
        !userId ||
        !walletAddress ||
        purchaseProcessingRef.current
      ) {
        return;
      }

      if (hasStripeEntitlement) {
        console.log(
          '[IAP] Stripe subscription detected, ignoring StoreKit purchase update'
        );
        settlePendingPurchase('success');
        try {
          await finishTransaction({ purchase, isConsumable: false });
        } catch (finishErr) {
          console.warn(
            '[IAP] Failed to finish ignored Apple purchase transaction',
            finishErr
          );
        }
        return;
      }

      purchaseProcessingRef.current = true;
      setLoading(true);

      try {
        console.log('[IAP] Verifying purchase with backend', {
          transactionId: purchase.transactionId,
          productId: purchase.productId,
        });
        const token =
          appAccountToken || (await getOrCreateAppAccountToken(userId));

        // The backend validates StoreKit 2 JWS blobs; `purchaseToken` on iOS is
        // the legacy Base64 receipt, so we always fetch the signed transaction by ID.
        const transactionIdentifier =
          purchase.transactionId ||
          (purchase as Partial<SubscriptionPurchase> & {
            originalTransactionIdentifierIOS?: string | null;
          }).originalTransactionIdentifierIOS;

        if (!transactionIdentifier) {
          throw new Error(
            'Purchase payload missing transaction identifier. Please try again.'
          );
        }

        console.log('[IAP] Fetching StoreKit JWS', {
          transactionIdentifier,
          productId: purchase.productId,
        });

        const signedTransaction =
          await getTransactionJwsIOS(transactionIdentifier);

        if (!signedTransaction || signedTransaction.split('.').length !== 3) {
          throw new Error(
            'Unable to load signed transaction for purchase. Please try again.'
          );
        }

      console.log(
        '[IAP] Received transaction JWS (length)',
        signedTransaction.length
      );

      const entitlement = await verifyApplePurchase({
        userId,
        walletAddress,
        signedTransaction,
        productId: purchase.productId,
        appAccountToken: token,
      });
        console.log('[IAP] Backend verification response', entitlement);

        setSubscription(mapEntitlementToSubscriptionStatus(entitlement));
        setError(null);
        await finishTransaction({ purchase, isConsumable: false });
        console.log('[IAP] Finished transaction for', purchase.transactionId);
        settlePendingPurchase('success');
      } catch (err: any) {
        console.error('[IAP] Failed to verify purchase', err);
        setError(err?.message || 'Purchase verification failed');
        Alert.alert('Purchase Error', err?.message || 'Verification failed');
        settlePendingPurchase('error');
      } finally {
        purchaseProcessingRef.current = false;
        setLoading(false);
      }
    },
    [
      shouldEnable,
      userId,
      walletAddress,
      appAccountToken,
      settlePendingPurchase,
      hasStripeEntitlement,
    ]
  );

  useEffect(() => {
    if (!shouldEnable) {
      return;
    }

    const purchaseSub = purchaseUpdatedListener(async (purchase) => {
      console.log('[IAP] Purchase updated event received', purchase);
      await handlePurchaseVerification(purchase);
    });

    const errorSub = purchaseErrorListener((err: PurchaseError) => {
      console.error('[IAP] Purchase error', err);
      if (err.code === 'E_USER_CANCELLED') {
        settlePendingPurchase('cancelled');
        return;
      }
      setError(err.message);
      settlePendingPurchase('error');
    });

    return () => {
      purchaseSub.remove();
      errorSub.remove();
    };
  }, [shouldEnable, handlePurchaseVerification, settlePendingPurchase]);

  const subscribe = useCallback<
    UseSubscriptionReturn['subscribe']
  >(
    async (params) => {
      if (!shouldEnable || !userId) {
        throw new Error('Apple subscriptions not available');
      }

      if (hasStripeEntitlement) {
        if (!walletAddress || !signMessage) {
          throw new Error(
            'Stripe subscription management requires wallet connection'
          );
        }

        try {
          console.log(
            '[IAP] Stripe subscription detected – opening customer portal instead of Apple purchase'
          );
          await openCustomerPortal(walletAddress, signMessage, userId);
          setTimeout(() => {
            console.log(
              '[IAP] Refreshing subscription after Stripe portal from subscribe() guard'
            );
            refresh();
          }, 2000);
          return 'success';
        } catch (err: any) {
          console.error(
            '[IAP] Failed to open Stripe customer portal from subscribe() guard',
            err
          );
          setError(err?.message || 'Unable to open Stripe customer portal');
          Alert.alert(
            'Subscription Error',
            err?.message || 'Unable to open Stripe portal'
          );
          return 'error';
        }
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
      const purchaseResultPromise = waitForPurchaseResult();

      try {
        console.log('[IAP] Starting purchase', {
          tier,
          productId,
          hasToken: Boolean(token),
        });
        await requestPurchase({
          type: 'subs',
          request: {
            ios: {
              sku: productId,
              appAccountToken: token,
              andDangerouslyFinishTransactionAutomatically: false,
            },
          },
        });
        console.log('[IAP] requestPurchase invoked successfully');
        const outcome = await purchaseResultPromise;
        return outcome;
      } catch (err: any) {
        console.error('[IAP] Failed to start purchase', err);
        if (err?.code === 'E_USER_CANCELLED') {
          settlePendingPurchase('cancelled');
          await purchaseResultPromise;
          return 'cancelled';
        }
        settlePendingPurchase('error');
        setError(err?.message || 'Unable to start purchase');
        await purchaseResultPromise;
        return 'error';
      } finally {
        setLoading(false);
      }
    },
    [
      shouldEnable,
      userId,
      appAccountToken,
      waitForPurchaseResult,
      settlePendingPurchase,
      hasStripeEntitlement,
      walletAddress,
      signMessage,
      refresh,
    ]
  );

  const manageSubscription = useCallback(async () => {
    if (!shouldEnable) {
      throw new Error('Apple subscriptions not available');
    }

    // If the backend reports a Stripe subscription (e.g. existing web subscriber),
    // route management through the Stripe customer portal instead of Apple's UI.
    if (hasStripeEntitlement) {
      if (!walletAddress || !signMessage || !userId) {
        throw new Error('Stripe subscription management requires wallet connection');
      }

      try {
        console.log('[IAP] Stripe subscription detected, opening customer portal');
        await openCustomerPortal(walletAddress, signMessage, userId);
        setTimeout(() => {
          console.log('[IAP] Refreshing subscription after Stripe portal');
          refresh();
        }, 2000);
        return;
      } catch (err) {
        console.error('[IAP] Failed to open Stripe customer portal', err);
        throw err;
      }
    }

    try {
      await deepLinkToSubscriptions();
    } catch (err) {
      console.warn('[IAP] Failed to deep link to subscriptions, using fallback');
      await Linking.openURL(fallbackManageUrl);
    }
  }, [shouldEnable, hasStripeEntitlement, walletAddress, signMessage, userId, refresh]);

  const restorePurchases = useCallback(async () => {
    if (!shouldEnable || !userId) {
      throw new Error('Apple subscriptions not available');
    }

    if (hasStripeEntitlement) {
      console.log(
        '[IAP] Stripe subscription detected, skipping Apple purchase restore'
      );
      return;
    }

    setLoading(true);
    setError(null);

    try {
      console.log('[IAP] Restoring purchases…');
      const purchases = await getAvailablePurchases();
      console.log('[IAP] Available purchases from StoreKit:', purchases);
      const matching = purchases.filter((purchase) =>
        Object.values(TIER_TO_PRODUCT_ID).includes(purchase.productId)
      );

      if (!matching.length) {
        console.log('[IAP] No matching Apple subscriptions to restore, refreshing status');
        await refresh();
        return;
      }

      console.log('[IAP] Restoring matching purchases', matching);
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
  }, [shouldEnable, userId, refresh, handlePurchaseVerification, hasStripeEntitlement]);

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
    provider: hasStripeEntitlement ? 'stripe' : 'apple',
    status: legacyStatus,
    isLoading: loading || checking,
    subscribe,
    manageSubscription,
    refresh,
    restorePurchases,
  };
}

