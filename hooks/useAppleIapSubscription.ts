import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import * as ExpoLinking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import {
  deepLinkToSubscriptions,
  endConnection,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  getTransactionJwsIOS,
  initConnection,
  isUserCancelledError,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type Purchase,
  type PurchaseError,
  type ProductSubscriptionIOS,
} from 'react-native-iap';
import { type SubscriptionStatus } from '@/services/stripeService';
import {
  APPLE_IAP_ENVIRONMENT_IS_EXPLICIT,
  APPLE_IAP_ENABLED,
  APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  DEFAULT_APPLE_ENVIRONMENT,
  getExistingSubscriptionMessage,
  isAppleIapLocalBackendAllowed,
  isExistingSubscriptionErrorMessage,
  normalizeAppleEnvironment,
  SUBSCRIPTION_PRODUCTS,
  TIER_TO_PRODUCT_ID,
  isIos,
  resolveSubscriptionApiTarget,
  type AppleEnvironment,
  type SubscriptionProduct,
  type Tier,
} from '@/subscriptions/constants';
import {
  BillingApiError,
  createStripePortalSession,
  fetchSubscriptionStatus,
  type FetchSubscriptionStatusOptions,
  getStoredAppAccountToken,
  persistAppAccountToken,
  resolveAppleIapContext,
  resolveAppleBillingApiError,
  type SubscriptionStatusResponse,
  verifyApplePurchase,
} from '@/subscriptions/api';
import {
  getEntitlementProvider,
  hasPaidEntitlement,
} from '@/subscriptions/entitlement';
import {
  getEntitlementUpdatedAt,
  mapEntitlementToSubscriptionStatus,
} from '@/subscriptions/normalize';
import {
  buildSubscriptionProductCatalog,
  getTierFromProductId,
} from '@/subscriptions/presentation';
import type {
  UseSubscriptionOptions,
  UseSubscriptionReturn,
} from './useStripeSubscription';

type PurchaseResult = 'success' | 'cancelled' | 'error';
type PurchasePhase = 'idle' | 'waiting_for_storekit' | 'verifying';
type PurchaseVerificationOutcome = 'confirmed_paid' | 'sync_pending';
type StoreKitConnectionState = 'idle' | 'connecting' | 'connected' | 'ended';

const defaultStatus: SubscriptionStatus = {
  hasSubscription: false,
  tier: 'free',
  isActive: false,
  usdLeftInPeriod: 0,
  usdSpentInPeriod: 0,
  maxUsdSpent: 0,
  updatedAt: undefined,
};

const fallbackManageUrl =
  'https://apps.apple.com/account/subscriptions?itscg=0176&itsct=apps_subs_manage';
const APPLE_PRODUCTS_UNAVAILABLE_MESSAGE =
  'Apple subscription products are currently unavailable. Please try again later.';
const APPLE_PRODUCTS_LOADING_MESSAGE =
  'App Store products are still loading. Please try again in a moment.';
const APPLE_PLAN_UNAVAILABLE_MESSAGE =
  'This subscription plan is not currently available in the App Store.';
const APPLE_CONTEXT_LOADING_MESSAGE =
  'Apple billing is still syncing. Pull to refresh and try again in a moment.';
const APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE =
  'App Store purchase updates are not ready yet. Please try again in a moment.';
const APPLE_PURCHASE_UPDATE_MISSING_MESSAGE =
  'We did not receive a purchase update from the App Store. Please try again.';
const APPLE_RESTORE_EXISTING_PURCHASE_MESSAGE =
  'Restoring your existing Apple subscription...';
const APPLE_ALREADY_OWNED_NO_RESTORE_MESSAGE =
  'Apple says this subscription is already owned, but no matching active purchase was available to restore. ' +
  'Open Manage on Apple to confirm the subscription, then refresh.';
const APPLE_BACKEND_URL_MISSING_MESSAGE =
  'Apple billing is not configured in this build. Subscription sync must use https://api.pryv.ai.';
const APPLE_BACKEND_URL_LOCAL_MESSAGE =
  'Apple IAP sync must use https://api.pryv.ai. This build is pointing to a local backend.';
const APPLE_ENVIRONMENT_UNSET_MESSAGE =
  'Apple billing is not configured correctly in this build. Set EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT to Sandbox for local/TestFlight or Production for App Store release builds.';
const FALLBACK_APPLE_PRODUCT_IDS = Object.values(TIER_TO_PRODUCT_ID);

type ServerEntitlementPayload = SubscriptionStatusResponse | null;

const resolveEffectiveEntitlementState = (entitlement?: ServerEntitlementPayload) => {
  const subscription = mapEntitlementToSubscriptionStatus(entitlement);
  return {
    subscription,
    hasPaidAccess: Boolean(subscription.hasSubscription),
    updatedAt: getEntitlementUpdatedAt(entitlement),
  };
};

const getRawApplePurchaseEnvironment = (
  purchase: Partial<Purchase> & { environmentIOS?: string | null }
) => {
  const rawEnvironment = purchase.environmentIOS;
  return typeof rawEnvironment === 'string' && rawEnvironment.trim()
    ? rawEnvironment.trim()
    : null;
};

export const resolveApplePurchaseVerificationEnvironment = (
  purchase: Partial<Purchase> & { environmentIOS?: string | null },
  fallbackEnvironment: AppleEnvironment
) => normalizeAppleEnvironment(getRawApplePurchaseEnvironment(purchase)) ?? fallbackEnvironment;

export const getApprovedAppleProductIds = (
  entitlement?: ServerEntitlementPayload
) => {
  const productIds = resolveAppleIapContext(entitlement)?.productIds ?? [];
  if (productIds.length > 0) {
    return productIds;
  }

  return APPLE_IAP_ENABLED ? FALLBACK_APPLE_PRODUCT_IDS : [];
};

export const getApplePurchaseProductId = (params: {
  approvedProductIds: readonly string[];
  productCatalog: readonly SubscriptionProduct[];
  tier: Tier;
}) => {
  const { approvedProductIds, productCatalog, tier } = params;
  const productId = productCatalog.find((product) => product.tier === tier)?.productId;

  if (!productId) {
    return null;
  }

  return approvedProductIds.includes(productId) ? productId : null;
};

const isAppleAlreadyOwnedPurchaseError = (error: unknown) => {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message ?? '')
      : '';

  return (
    code.toUpperCase().includes('ALREADY_OWNED') ||
    /item\s+already\s+owned|already\s+owned/i.test(message)
  );
};

export function useAppleIapSubscription({
  userId,
  walletAddress,
  signMessage,
  enabled = true,
}: UseSubscriptionOptions = {}): UseSubscriptionReturn {
  const subscriptionApiTarget = useMemo(() => resolveSubscriptionApiTarget(), []);
  const shouldEnable = enabled && isIos && Boolean(userId && walletAddress && signMessage);
  const canUseApplePurchaseFlow = shouldEnable && APPLE_IAP_ENABLED;
  const allowLocalAppleIapBackend = isAppleIapLocalBackendAllowed();
  const appleEnvironmentConfigError =
    !__DEV__ && !APPLE_IAP_ENVIRONMENT_IS_EXPLICIT ? APPLE_ENVIRONMENT_UNSET_MESSAGE : null;
  const appleBillingBackendError = useMemo(() => {
    if (subscriptionApiTarget.isMissing) {
      return APPLE_BACKEND_URL_MISSING_MESSAGE;
    }
    if (subscriptionApiTarget.isLoopback && !allowLocalAppleIapBackend) {
      return APPLE_BACKEND_URL_LOCAL_MESSAGE;
    }
    return null;
  }, [allowLocalAppleIapBackend, subscriptionApiTarget]);
  const appleBillingConfigError =
    appleEnvironmentConfigError ?? appleBillingBackendError;
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appAccountToken, setAppAccountToken] = useState<string | null>(null);
  const [approvedProductIds, setApprovedProductIds] = useState<readonly string[]>([]);
  const [productCatalog, setProductCatalog] = useState<readonly SubscriptionProduct[]>([]);
  const [hasResolvedAppleProductIds, setHasResolvedAppleProductIds] = useState(false);
  const [storeKitReady, setStoreKitReady] = useState(false);
  const [purchaseListenersReady, setPurchaseListenersReady] = useState(false);
  const [, setPurchasePhase] = useState<PurchasePhase>('idle');
  const [, setStoreKitConnectionState] = useState<StoreKitConnectionState>('idle');
  const purchaseProcessingRef = useRef(false);
  const lastPurchaseErrorRef = useRef<PurchaseError | null>(null);
  const lastServerUpdateRef = useRef<number | null>(null);
  const appAccountTokenRef = useRef<string | null>(null);
  const connectionStateRef = useRef<StoreKitConnectionState>('idle');
  const shouldEnableRef = useRef(shouldEnable);
  const hasStripeEntitlementRef = useRef(false);
  const handlePurchaseVerificationRef = useRef<
    (purchase: Purchase) => Promise<void>
  >(async () => {});
  const settlePendingPurchaseRef = useRef<(result: PurchaseResult) => void>(() => {});
  const listenerStateRef = useRef<{
    attached: boolean;
    purchaseSub?: { remove: () => void };
    errorSub?: { remove: () => void };
  }>({ attached: false });
  const setConnectionState = useCallback((nextState: StoreKitConnectionState) => {
    connectionStateRef.current = nextState;
    setStoreKitConnectionState(nextState);
  }, []);
  const resetPurchaseListenerState = useCallback(() => {
    listenerStateRef.current = {
      attached: false,
      purchaseSub: undefined,
      errorSub: undefined,
    };
    setPurchaseListenersReady(false);
  }, []);
  const attachPurchaseListeners = useCallback(() => {
    if (listenerStateRef.current.attached) {
      return true;
    }

    try {
      const purchaseSub = purchaseUpdatedListener(async (purchase) => {
        if (!shouldEnableRef.current) {
          return;
        }
        await handlePurchaseVerificationRef.current(purchase);
      });

      const errorSub = purchaseErrorListener((err: PurchaseError) => {
        if (!shouldEnableRef.current) {
          return;
        }
        lastPurchaseErrorRef.current = err;
        if (isUserCancelledError(err)) {
          settlePendingPurchaseRef.current('cancelled');
          return;
        }
        setError(
          isAppleAlreadyOwnedPurchaseError(err)
            ? APPLE_RESTORE_EXISTING_PURCHASE_MESSAGE
            : err.message
        );
        settlePendingPurchaseRef.current('error');
      });

      listenerStateRef.current = {
        attached: true,
        purchaseSub,
        errorSub,
      };
      setPurchaseListenersReady(true);
      setError((currentError) =>
        currentError === APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE ? null : currentError
      );
      return true;
    } catch {
      resetPurchaseListenerState();
      if (!hasStripeEntitlementRef.current) {
        setError(APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE);
      }
      return false;
    }
  }, [resetPurchaseListenerState]);
  const pendingPurchaseRef = useRef<{
    phase: 'verifying' | 'waiting_for_storekit';
    resolve: (result: PurchaseResult) => void;
    timeoutId?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const nextForegroundRefreshShouldUseLiveRef = useRef(false);

  useEffect(() => {
    shouldEnableRef.current = shouldEnable;
  }, [shouldEnable]);

  const persistResolvedAppAccountToken = useCallback(
    (token?: string | null) => {
      const normalizedToken = token?.trim();
      if (!userId || !normalizedToken) {
        return;
      }

      void persistAppAccountToken(userId, normalizedToken).catch(() => {});
    },
    [userId]
  );

  const applyFallbackAppleProductIds = useCallback(() => {
    if (!canUseApplePurchaseFlow) {
      return;
    }

    setApprovedProductIds(FALLBACK_APPLE_PRODUCT_IDS);
    setHasResolvedAppleProductIds(true);
  }, [canUseApplePurchaseFlow]);

  useEffect(() => {
    if (!canUseApplePurchaseFlow || !userId) {
      return;
    }

    let cancelled = false;

    void getStoredAppAccountToken(userId)
      .then((token) => {
        if (cancelled || !token) {
          return;
        }
        setAppAccountToken((current) => {
          const resolvedToken = current ?? token;
          appAccountTokenRef.current = resolvedToken;
          return resolvedToken;
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [canUseApplePurchaseFlow, userId]);

  const applyEntitlementResponse = useCallback(
    (entitlement?: ServerEntitlementPayload) => {
      const appleIapContext = resolveAppleIapContext(entitlement);
      const nextApprovedProductIds = getApprovedAppleProductIds(entitlement);
      setSubscription(mapEntitlementToSubscriptionStatus(entitlement));
      setAppAccountToken((current) => {
        const resolvedToken = appleIapContext?.appAccountToken ?? current ?? null;
        appAccountTokenRef.current = resolvedToken;
        return resolvedToken;
      });
      persistResolvedAppAccountToken(appleIapContext?.appAccountToken);
      setApprovedProductIds(nextApprovedProductIds);
      setHasResolvedAppleProductIds(true);
      if (nextApprovedProductIds.length === 0) {
        setProductCatalog([]);
      }
      lastServerUpdateRef.current = getEntitlementUpdatedAt(entitlement);
      return entitlement;
    },
    [persistResolvedAppAccountToken]
  );

  const fetchBestServerEntitlement = useCallback(async (
    options: FetchSubscriptionStatusOptions = {}
  ): Promise<ServerEntitlementPayload> => {
    if (!shouldEnable || !userId || !walletAddress || !signMessage) {
      throw new Error('Apple subscriptions not available');
    }
    if (appleBillingBackendError) {
      throw new Error(appleBillingBackendError);
    }

    const entitlement = await fetchSubscriptionStatus(
      userId,
      walletAddress,
      signMessage,
      options
    );
    return entitlement;
  }, [
    appleBillingBackendError,
    shouldEnable,
    signMessage,
    userId,
    walletAddress,
  ]);

  const pollForUpdatedStatus = useCallback(
    async (): Promise<PurchaseVerificationOutcome> => {
      if (!shouldEnable || !userId) {
        throw new Error('Apple subscriptions not available');
      }

      const maxAttempts = 5;
      let delayMs = 2000;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const entitlement = await fetchBestServerEntitlement();
        const resolvedEntitlement = resolveEffectiveEntitlementState(entitlement);

        if (resolvedEntitlement.hasPaidAccess) {
          applyEntitlementResponse(entitlement);
          return 'confirmed_paid';
        }

        if (attempt < maxAttempts - 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
          delayMs *= 2;
        }
      }

      throw new Error('Subscription update not detected');
    },
    [applyEntitlementResponse, fetchBestServerEntitlement, shouldEnable, userId]
  );

  const confirmPaidServerEntitlement = useCallback(
    async (entitlement?: ServerEntitlementPayload): Promise<PurchaseVerificationOutcome> => {
      const resolvedEntitlement = resolveEffectiveEntitlementState(entitlement);

      if (resolvedEntitlement.hasPaidAccess) {
        applyEntitlementResponse(entitlement);
        return 'confirmed_paid';
      }

      if (!shouldEnable || !userId) {
        return resolvedEntitlement.hasPaidAccess ? 'confirmed_paid' : 'sync_pending';
      }
      try {
        return await pollForUpdatedStatus();
      } catch (pollError) {
        return 'sync_pending';
      }
    },
    [applyEntitlementResponse, pollForUpdatedStatus, shouldEnable, userId]
  );

  const settlePendingPurchase = useCallback(
    (result: PurchaseResult) => {
      if (!pendingPurchaseRef.current) {
        return;
      }
      setPurchasePhase('idle');
      pendingPurchaseRef.current.resolve(result);
      if (pendingPurchaseRef.current.timeoutId) {
        clearTimeout(pendingPurchaseRef.current.timeoutId);
      }
      pendingPurchaseRef.current = null;
    },
    []
  );

  useEffect(() => {
    settlePendingPurchaseRef.current = settlePendingPurchase;
  }, [settlePendingPurchase]);

  const beginPendingPurchaseVerification = useCallback(() => {
    if (!pendingPurchaseRef.current) {
      return;
    }

    pendingPurchaseRef.current.phase = 'verifying';
    setPurchasePhase('verifying');
    if (pendingPurchaseRef.current.timeoutId) {
      clearTimeout(pendingPurchaseRef.current.timeoutId);
      pendingPurchaseRef.current.timeoutId = undefined;
    }
  }, []);

  const waitForPurchaseResult = useCallback(() => {
    if (pendingPurchaseRef.current) {
      settlePendingPurchase('error');
    }

    return new Promise<PurchaseResult>((resolve) => {
      setPurchasePhase('waiting_for_storekit');
      const timeoutId = setTimeout(() => {
        if (
          pendingPurchaseRef.current?.resolve === resolve &&
          pendingPurchaseRef.current.phase === 'waiting_for_storekit'
        ) {
          pendingPurchaseRef.current = null;
          setPurchasePhase('idle');
          setError((prev) => prev ?? APPLE_PURCHASE_UPDATE_MISSING_MESSAGE);
          resolve('error');
        }
      }, 60000);

      pendingPurchaseRef.current = {
        resolve,
        timeoutId,
        phase: 'waiting_for_storekit',
      };
    });
  }, [settlePendingPurchase]);

  useEffect(() => {
    return () => {
      if (pendingPurchaseRef.current?.timeoutId) {
        clearTimeout(pendingPurchaseRef.current.timeoutId);
      }
      pendingPurchaseRef.current = null;
    };
  }, []);

  const refresh = useCallback(async (
    options: FetchSubscriptionStatusOptions = {}
  ) => {
    if (!shouldEnable || !userId) {
      setSubscription(null);
      setAppAccountToken(null);
      appAccountTokenRef.current = null;
      setApprovedProductIds([]);
      setHasResolvedAppleProductIds(false);
      setProductCatalog([]);
      lastServerUpdateRef.current = null;
      return;
    }

    setChecking(true);
    try {
      const entitlement = await fetchBestServerEntitlement(options);
      applyEntitlementResponse(entitlement);
      setError(null);
    } catch (err: any) {
      const { message: appleBillingErrorMessage, parsedError } =
        resolveAppleBillingApiError(err);
      applyFallbackAppleProductIds();
      setError(
        appleBillingErrorMessage ?? err?.message ?? 'Unable to load subscription status'
      );
    } finally {
      setChecking(false);
    }
  }, [
    shouldEnable,
    userId,
    fetchBestServerEntitlement,
    applyEntitlementResponse,
    applyFallbackAppleProductIds,
  ]);

  const openStripePortal = useCallback(async () => {
    if (!userId || !walletAddress || !signMessage) {
      throw new Error('Stripe subscription management requires wallet connection');
    }

    const returnUrl = ExpoLinking.createURL('/manage');
    const portalUrl = await createStripePortalSession({
      userId,
      walletAddress,
      signMessage,
      returnUrl,
    });

    await WebBrowser.openAuthSessionAsync(portalUrl, returnUrl);
    await refresh({ live: true });
  }, [refresh, signMessage, userId, walletAddress]);

  const normalizedProvider = (subscription?.provider ?? '').toLowerCase();
  const hasStripeEntitlement = normalizedProvider === 'stripe';

  useEffect(() => {
    hasStripeEntitlementRef.current = hasStripeEntitlement;
  }, [hasStripeEntitlement]);

  useEffect(() => {
    if (!shouldEnable) {
      return;
    }

    // Resolve the backend entitlement immediately on auth/bootstrap so
    // existing Stripe subscribers don't depend on StoreKit startup.
    refresh();
  }, [refresh, shouldEnable]);

  useEffect(() => {
    if (!shouldEnable) {
      return;
    }

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        const shouldUseLiveRefresh = nextForegroundRefreshShouldUseLiveRef.current;
        nextForegroundRefreshShouldUseLiveRef.current = false;
        void refresh({ live: shouldUseLiveRefresh });
      }
    });

    return () => {
      subscription.remove();
    };
  }, [refresh, shouldEnable]);

  useEffect(() => {
    if (!shouldEnable) {
      setSubscription(null);
      setAppAccountToken(null);
      appAccountTokenRef.current = null;
      connectionStateRef.current = 'idle';
      setApprovedProductIds([]);
      setHasResolvedAppleProductIds(false);
      setError(null);
      setProductCatalog([]);
      setStoreKitReady(false);
      setPurchaseListenersReady(false);
      setPurchasePhase('idle');
      setStoreKitConnectionState('idle');
      listenerStateRef.current = { attached: false };
      lastServerUpdateRef.current = null;
    }
  }, [shouldEnable]);

  useEffect(() => {
    if (!canUseApplePurchaseFlow) {
      return;
    }

    let cancelled = false;

    const connect = async () => {
      if (connectionStateRef.current === 'connected' || connectionStateRef.current === 'connecting') {
        return;
      }

      const maxAttempts = 2;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          setConnectionState('connecting');
          await initConnection();

          if (cancelled) {
            setConnectionState('ended');
            await endConnection().catch(() => {});
            return;
          }

          setConnectionState('connected');
          attachPurchaseListeners();
          setStoreKitReady(true);
          setError((currentError) =>
            currentError === 'Failed to connect to App Store' ? null : currentError
          );
          return;
        } catch (err) {
          setConnectionState('idle');
          setStoreKitReady(false);

          if (cancelled) {
            return;
          }

          resetPurchaseListenerState();
          if (attempt < maxAttempts - 1) {
            continue;
          }

          if (!hasStripeEntitlementRef.current) {
            setError('Failed to connect to App Store');
          }
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      resetPurchaseListenerState();
      if (connectionStateRef.current === 'connected') {
        setConnectionState('ended');
        setStoreKitReady(false);
        endConnection().catch(() => {});
      } else {
        if (connectionStateRef.current === 'connecting') {
          setConnectionState('idle');
        }
      }
    };
  }, [
    attachPurchaseListeners,
    canUseApplePurchaseFlow,
    resetPurchaseListenerState,
    setConnectionState,
  ]);

  useEffect(() => {
    if (!canUseApplePurchaseFlow || !storeKitReady) {
      return;
    }

    if (!hasResolvedAppleProductIds) {
      return;
    }

    const loadProducts = async () => {
      if (appleBillingBackendError) {
        setProductCatalog([]);
        if (!hasStripeEntitlementRef.current) {
          setError(appleBillingBackendError);
        }
        return;
      }

      if (approvedProductIds.length === 0) {
        setProductCatalog([]);
        if (!hasStripeEntitlementRef.current) {
          setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
        }
        return;
      }

      try {
        const storeProducts = await fetchProducts({
          skus: [...approvedProductIds],
          type: 'subs',
        });
        const approvedProductIdSet = new Set(approvedProductIds);
        const appleProducts = (storeProducts ?? []).filter(
          (product): product is ProductSubscriptionIOS =>
            product.platform === 'ios' &&
            product.type === 'subs' &&
            approvedProductIdSet.has(product.id) &&
            Boolean(getTierFromProductId(product.id))
        );
        const nextProductCatalog = buildSubscriptionProductCatalog(appleProducts);
        setProductCatalog(nextProductCatalog);
        if (nextProductCatalog.length === 0) {
          if (!hasStripeEntitlementRef.current) {
            setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
          }
          return;
        }
        setError((currentError) =>
          currentError === APPLE_PRODUCTS_UNAVAILABLE_MESSAGE ? null : currentError
        );
      } catch {
        if (!hasStripeEntitlementRef.current) {
          setError('Failed to load App Store products');
        }
      }
    };

    void loadProducts();
  }, [
    appleBillingBackendError,
    approvedProductIds,
    canUseApplePurchaseFlow,
    hasResolvedAppleProductIds,
    storeKitReady,
  ]);

  const handlePurchaseVerification = useCallback(
    async (purchase: Purchase) => {
      if (!shouldEnable || !userId || !walletAddress || !signMessage) {
        return;
      }

      if (purchaseProcessingRef.current) {
        return;
      }

      beginPendingPurchaseVerification();

      if (hasStripeEntitlement) {
        settlePendingPurchase('success');
        try {
          await finishTransaction({ purchase, isConsumable: false });
        } catch {}
        return;
      }

      if (appleBillingConfigError) {
        setError(appleBillingConfigError);
        settlePendingPurchase('error');
        return;
      }

      purchaseProcessingRef.current = true;
      setLoading(true);

      try {
        const verificationEnvironment = resolveApplePurchaseVerificationEnvironment(
          purchase,
          DEFAULT_APPLE_ENVIRONMENT
        );
        const token = appAccountTokenRef.current ?? undefined;

        // The backend validates StoreKit 2 JWS blobs; `purchaseToken` on iOS is
        // the legacy Base64 receipt, so we always fetch the signed transaction by ID.
        // `getTransactionJwsIOS` expects the StoreKit SKU (product identifier), not the
        // numeric transaction id returned by StoreKit events.
        const storeKitSku = purchase.productId;

        if (!storeKitSku) {
          throw new Error(
            'Purchase payload missing product identifier. Please try again.'
          );
        }

        const signedTransaction = await getTransactionJwsIOS(storeKitSku);

        if (!signedTransaction || signedTransaction.split('.').length !== 3) {
          throw new Error(
            'Unable to load signed transaction for purchase. Please try again.'
          );
        }


        const entitlement = await verifyApplePurchase({
          userId,
          walletAddress,
          signMessage,
          environment: verificationEnvironment,
          signedTransaction,
          productId: purchase.productId,
          appAccountToken: token,
        });

        const verificationOutcome = await confirmPaidServerEntitlement(entitlement);
        await finishTransaction({ purchase, isConsumable: false });

        if (verificationOutcome === 'confirmed_paid') {
          setError(null);
          settlePendingPurchase('success');
          return;
        }

        setError(APPLE_PURCHASE_SYNC_PENDING_MESSAGE);
        settlePendingPurchase('error');
        return;
      } catch (err: any) {
        const { message: appleBillingErrorMessage, parsedError } =
          resolveAppleBillingApiError(err);

        if (err instanceof BillingApiError && err.status === 409) {
          if (parsedError?.expectedAppAccountToken) {
            const refreshedToken = parsedError.expectedAppAccountToken.trim();
            if (refreshedToken) {
              setAppAccountToken(refreshedToken);
              appAccountTokenRef.current = refreshedToken;
              persistResolvedAppAccountToken(refreshedToken);
            }

            try {
              const latestEntitlement = await fetchBestServerEntitlement();
              applyEntitlementResponse(latestEntitlement);
            } catch {}

            setError(APPLE_CONTEXT_LOADING_MESSAGE);
            settlePendingPurchase('error');
            return;
          }

          try {
            await finishTransaction({ purchase, isConsumable: false });
          } catch {}
          try {
            const latestEntitlement = await fetchBestServerEntitlement();
            applyEntitlementResponse(latestEntitlement);
            const latestStatus =
              mapEntitlementToSubscriptionStatus(latestEntitlement);
            if (latestStatus.hasSubscription) {
              setError(null);
              settlePendingPurchase('success');
            } else {
              setError(
                'Subscription status changed while this purchase was processing. Please review the latest billing options.'
              );
              settlePendingPurchase('error');
            }
          } catch (refreshError: any) {
            setError(refreshError?.message || 'Failed to refresh subscription state');
            settlePendingPurchase('error');
          }
          return;
        }
        if (err instanceof BillingApiError) {
          if (parsedError?.retryable) {
            try {
              await refresh();
            } catch {}
            setError(
              appleBillingErrorMessage ??
                'Apple server verification is temporarily unavailable. Please try again shortly.'
            );
            settlePendingPurchase('error');
            return;
          }
        }
        setError(
          appleBillingErrorMessage ?? err?.message ?? 'Purchase verification failed'
        );
        settlePendingPurchase('error');
      } finally {
        purchaseProcessingRef.current = false;
        setLoading(false);
      }
    },
    [
      appleBillingConfigError,
      shouldEnable,
      userId,
      walletAddress,
      signMessage,
      settlePendingPurchase,
      hasStripeEntitlement,
      confirmPaidServerEntitlement,
      beginPendingPurchaseVerification,
      applyEntitlementResponse,
      fetchBestServerEntitlement,
      persistResolvedAppAccountToken,
      refresh,
    ]
  );

  useEffect(() => {
    handlePurchaseVerificationRef.current = handlePurchaseVerification;
  }, [handlePurchaseVerification]);

  const replayAvailablePurchases = useCallback(async () => {
    const purchases = await getAvailablePurchases();
    const approvedProductIdSet = new Set(approvedProductIds);
    const matching = purchases.filter((purchase) =>
      approvedProductIdSet.has(purchase.productId)
    );

    if (!matching.length) {
      return false;
    }

    const latestTx = Math.max(
      ...matching
        .map((p) => Number(p.transactionDate ?? 0))
        .filter((n) => Number.isFinite(n) && n > 0),
      0
    );
    const lastUpdate =
      lastServerUpdateRef.current ??
      (subscription?.updatedAt ?? null) ??
      null;

    if (subscription?.hasSubscription && lastUpdate && latestTx <= lastUpdate) {
      return true;
    }

    const purchasesToReplay = [...matching].sort(
      (left, right) =>
        Number(left.transactionDate ?? 0) - Number(right.transactionDate ?? 0)
    );

    for (const purchase of purchasesToReplay) {
      await handlePurchaseVerification(purchase as Purchase);
    }

    return true;
  }, [approvedProductIds, handlePurchaseVerification, subscription]);

  const recoverAlreadyOwnedPurchase = useCallback(
    async (
      existingPurchaseResultPromise?: Promise<PurchaseResult>
    ): Promise<PurchaseResult> => {
      setError(APPLE_RESTORE_EXISTING_PURCHASE_MESSAGE);

      const replayResultPromise = pendingPurchaseRef.current
        ? existingPurchaseResultPromise ?? waitForPurchaseResult()
        : waitForPurchaseResult();

      try {
        const replayedPurchase = await replayAvailablePurchases();

        if (replayedPurchase) {
          const replayOutcome = await replayResultPromise;
          if (replayOutcome === 'success') {
            return 'success';
          }
        } else {
          settlePendingPurchase('error');
          await replayResultPromise;
        }

        const latestEntitlement = await fetchBestServerEntitlement({
          live: true,
        });
        applyEntitlementResponse(latestEntitlement);
        const latestStatus = mapEntitlementToSubscriptionStatus(latestEntitlement);

        if (latestStatus.hasSubscription) {
          setError(null);
          return 'success';
        }

        setError(
          replayedPurchase
            ? APPLE_PURCHASE_SYNC_PENDING_MESSAGE
            : APPLE_ALREADY_OWNED_NO_RESTORE_MESSAGE
        );
        return 'error';
      } catch (restoreError: any) {
        settlePendingPurchase('error');
        await replayResultPromise;
        const { message: appleBillingErrorMessage } =
          resolveAppleBillingApiError(restoreError);
        setError(
          appleBillingErrorMessage ??
            restoreError?.message ??
            'Unable to restore existing Apple subscription'
        );
        return 'error';
      }
    },
    [
      applyEntitlementResponse,
      fetchBestServerEntitlement,
      replayAvailablePurchases,
      settlePendingPurchase,
      waitForPurchaseResult,
    ]
  );

  const subscribe = useCallback<
    UseSubscriptionReturn['subscribe']
  >(
    async (params) => {
      if (!shouldEnable || !userId) {
        throw new Error('Apple subscriptions not available');
      }

      const localSubscriptionMessage = subscription?.hasSubscription
        ? getExistingSubscriptionMessage(subscription.provider)
        : null;

      if (localSubscriptionMessage) {
        setError(localSubscriptionMessage);
        throw new Error(localSubscriptionMessage);
      }

      try {
        const latestEntitlement = await fetchBestServerEntitlement();
        const latestStatus = mapEntitlementToSubscriptionStatus(latestEntitlement);

        applyEntitlementResponse(latestEntitlement);

        if (latestStatus.hasSubscription) {
          const existingSubscriptionMessage = getExistingSubscriptionMessage(
            latestStatus.provider
          );
          setError(existingSubscriptionMessage);
          throw new Error(existingSubscriptionMessage);
        }
      } catch (preflightError: any) {
        if (isExistingSubscriptionErrorMessage(preflightError?.message)) {
          throw preflightError;
        }

      }

      if (!APPLE_IAP_ENABLED) {
        const message = 'Apple subscriptions are disabled in this build.';
        setError(message);
        throw new Error(message);
      }

      if (appleBillingConfigError) {
        setError(appleBillingConfigError);
        throw new Error(appleBillingConfigError);
      }

      const tier = params?.tier ?? 'basic';
      if (!storeKitReady || !hasResolvedAppleProductIds) {
        setError(APPLE_PRODUCTS_LOADING_MESSAGE);
        throw new Error(APPLE_PRODUCTS_LOADING_MESSAGE);
      }

      if (!purchaseListenersReady) {
        setError(APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE);
        throw new Error(APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE);
      }

      if (approvedProductIds.length === 0) {
        setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
        throw new Error(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
      }

      const productId = getApplePurchaseProductId({
        approvedProductIds,
        productCatalog,
        tier,
      });
      if (!productId) {
        setError(APPLE_PLAN_UNAVAILABLE_MESSAGE);
        throw new Error(APPLE_PLAN_UNAVAILABLE_MESSAGE);
      }

      let token = appAccountTokenRef.current ?? undefined;
      if (!token) {
        try {
          await refresh();
        } catch {}
        token = appAccountTokenRef.current ?? undefined;
      }

      if (!token) {
        setError(APPLE_CONTEXT_LOADING_MESSAGE);
        return 'error';
      }

      setLoading(true);
      setError(null);
      lastPurchaseErrorRef.current = null;
      const purchaseResultPromise = waitForPurchaseResult();

      try {
        await requestPurchase({
          type: 'subs',
          request: {
            apple: {
              sku: productId,
              appAccountToken: token,
              andDangerouslyFinishTransactionAutomatically: false,
            },
          },
        });
        const outcome = await purchaseResultPromise;
        if (
          outcome === 'error' &&
          isAppleAlreadyOwnedPurchaseError(lastPurchaseErrorRef.current)
        ) {
          return await recoverAlreadyOwnedPurchase();
        }
        return outcome;
      } catch (err: any) {
        if (err?.code === 'E_USER_CANCELLED') {
          settlePendingPurchase('cancelled');
          await purchaseResultPromise;
          return 'cancelled';
        }
        if (isAppleAlreadyOwnedPurchaseError(err)) {
          return await recoverAlreadyOwnedPurchase(purchaseResultPromise);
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
      applyEntitlementResponse,
      appleBillingConfigError,
      shouldEnable,
      userId,
      approvedProductIds,
      fetchBestServerEntitlement,
      hasResolvedAppleProductIds,
      purchaseListenersReady,
      productCatalog,
      recoverAlreadyOwnedPurchase,
      settlePendingPurchase,
      storeKitReady,
      refresh,
      subscription,
      waitForPurchaseResult,
    ]
  );

  const manageSubscription = useCallback(async () => {
    if (!shouldEnable) {
      throw new Error('Apple subscriptions not available');
    }

    // If the backend reports a Stripe subscription (e.g. existing web subscriber),
    // route management through the Stripe customer portal instead of Apple's UI.
    if (hasStripeEntitlement) {
      await openStripePortal();
      return;
    }

    try {
      nextForegroundRefreshShouldUseLiveRef.current = true;
      await deepLinkToSubscriptions();
    } catch {
      await Linking.openURL(fallbackManageUrl);
    }
  }, [shouldEnable, hasStripeEntitlement, openStripePortal]);

  const restorePurchases = useCallback(async () => {
    if (!shouldEnable || !userId) {
      throw new Error('Apple subscriptions not available');
    }

    if (!APPLE_IAP_ENABLED) {
      throw new Error('Apple subscriptions are disabled in this build.');
    }

    if (hasStripeEntitlement) {
      return;
    }

    if (appleBillingConfigError) {
      setError(appleBillingConfigError);
      throw new Error(appleBillingConfigError);
    }

    setLoading(true);
    setError(null);

    try {
      await replayAvailablePurchases();
      await refresh({ live: true });
    } catch (err: any) {
      const { message: appleBillingErrorMessage } = resolveAppleBillingApiError(err);
      setError(appleBillingErrorMessage ?? err?.message ?? 'Restore failed');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [
    appleBillingConfigError,
    shouldEnable,
    userId,
    refresh,
    hasStripeEntitlement,
    replayAvailablePurchases,
  ]);

  const legacyStatus: SubscriptionStatus = useMemo(() => {
    if (!subscription) return defaultStatus;

    return {
      ...defaultStatus,
      ...subscription,
      hasSubscription: subscription.hasSubscription ?? false,
      tier: subscription.tier ?? 'free',
      willAutoRenew: subscription.willAutoRenew,
      will_auto_renew: subscription.will_auto_renew,
    };
  }, [subscription]);

  if (!shouldEnable) {
    return {
      subscription: null,
      isSubscribed: false,
      loading: false,
      checking: false,
      error: null,
      provider: 'unknown',
      status: defaultStatus,
      isLoading: false,
      subscribe: async () => 'error',
      manageSubscription: async () => undefined,
      refresh: async () => undefined,
      restorePurchases: APPLE_IAP_ENABLED ? async () => undefined : undefined,
      productCatalog: SUBSCRIPTION_PRODUCTS,
    };
  }

  return {
    subscription,
    isSubscribed: subscription?.hasSubscription ?? false,
    loading,
    checking,
    error,
    provider: hasStripeEntitlement
      ? 'stripe'
      : subscription?.hasSubscription
      ? 'apple'
      : 'unknown',
    productCatalog,
    status: legacyStatus,
    isLoading: loading || checking,
    subscribe,
    manageSubscription,
    refresh,
    restorePurchases: APPLE_IAP_ENABLED ? restorePurchases : undefined,
  };
}
