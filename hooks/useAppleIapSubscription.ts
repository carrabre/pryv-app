import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform } from 'react-native';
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
  APPLE_IAP_ENABLED,
  SUBSCRIPTION_PRODUCTS,
  TIER_TO_PRODUCT_ID,
  isIos,
  type SubscriptionProduct,
  type Tier,
} from '@/subscriptions/constants';
import {
  BillingApiError,
  createStripePortalSession,
  fetchSubscriptionStatus,
  getAppleVerifyErrorMessage,
  getStoredAppAccountToken,
  persistAppAccountToken,
  parseAppleVerifyError,
  resolveAppleIapContext,
  type SubscriptionStatusResponse,
  verifyApplePurchase,
} from '@/subscriptions/api';
import {
  getEntitlementProvider,
  hasPaidEntitlement,
} from '@/subscriptions/entitlement';
import {
  getEntitlementHasSubscription,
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
const FALLBACK_APPLE_PRODUCT_IDS = Object.values(TIER_TO_PRODUCT_ID);

const debugLog = (...args: unknown[]) => {
  if (!__DEV__) {
    return;
  }
  console.log(...args);
};

type ServerEntitlementPayload = SubscriptionStatusResponse | null;

const resolveEntitlementBranch = (entitlement?: ServerEntitlementPayload) => {
  if (!hasPaidEntitlement(entitlement)) {
    return 'free';
  }

  const provider = getEntitlementProvider(entitlement);
  if (provider === 'stripe') {
    return 'stripe';
  }

  if (provider === 'apple') {
    return 'apple';
  }

  return 'free';
};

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

export function useAppleIapSubscription({
  userId,
  walletAddress,
  signMessage,
  enabled = true,
}: UseSubscriptionOptions = {}): UseSubscriptionReturn {
  const shouldEnable = enabled && isIos && Boolean(userId && walletAddress && signMessage);
  const canUseApplePurchaseFlow = shouldEnable && APPLE_IAP_ENABLED;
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
  const purchaseProcessingRef = useRef(false);
  const lastServerUpdateRef = useRef<number | null>(null);
  const appAccountTokenRef = useRef<string | null>(null);
  const connectionStateRef = useRef<'idle' | 'connecting' | 'connected' | 'ended'>('idle');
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
  const lastLogKeyRef = useRef<Record<string, string>>({});

  const logWhenChanged = useCallback((key: string, message: string, payload?: Record<string, unknown>) => {
    const next = payload ? JSON.stringify(payload) : message;
    if (lastLogKeyRef.current[key] === next) {
      return;
    }
    lastLogKeyRef.current[key] = next;
    debugLog(message, ...(payload ? [payload] : []));
  }, []);
  const pendingPurchaseRef = useRef<{
    phase: 'verifying' | 'waiting_for_storekit';
    resolve: (result: PurchaseResult) => void;
    timeoutId?: ReturnType<typeof setTimeout>;
  } | null>(null);

  useEffect(() => {
    logWhenChanged('iap.init', '🚀 [IAP] Hook state', {
      enabled,
      shouldEnable,
      appleIapEnabled: APPLE_IAP_ENABLED,
      canUseApplePurchaseFlow,
      hasUserId: Boolean(userId),
      hasWalletAddress: Boolean(walletAddress),
      hasSignMessage: Boolean(signMessage),
      platform: Platform.OS,
    });
  }, [
    canUseApplePurchaseFlow,
    enabled,
    logWhenChanged,
    shouldEnable,
    signMessage,
    userId,
    walletAddress,
  ]);

  useEffect(() => {
    shouldEnableRef.current = shouldEnable;
  }, [shouldEnable]);

  const persistResolvedAppAccountToken = useCallback(
    (token?: string | null) => {
      const normalizedToken = token?.trim();
      if (!userId || !normalizedToken) {
        return;
      }

      void persistAppAccountToken(userId, normalizedToken).catch((err) => {
        console.warn('[IAP] Failed to persist appAccountToken', err);
      });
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
      .catch((err) => {
        console.warn('[IAP] Failed to load cached appAccountToken', err);
      });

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

  const fetchBestServerEntitlement = useCallback(async (): Promise<ServerEntitlementPayload> => {
    if (!shouldEnable || !userId || !walletAddress || !signMessage) {
      throw new Error('Apple subscriptions not available');
    }

    const entitlement = await fetchSubscriptionStatus(
      userId,
      walletAddress,
      signMessage
    );

    logWhenChanged(
      'iap.raw_status',
      '[IAP] Direct /subscription-status payload',
      (entitlement ?? {}) as Record<string, unknown>
    );
    logWhenChanged('iap.entitlement_branch', '[IAP] Resolved entitlement branch', {
      branch: resolveEntitlementBranch(entitlement),
      hasSubscription: getEntitlementHasSubscription(entitlement),
      provider: entitlement?.provider ?? null,
      status: entitlement?.status ?? null,
      uiState: entitlement?.ui_state ?? entitlement?.uiState ?? null,
    });

    return entitlement;
  }, [logWhenChanged, shouldEnable, signMessage, userId, walletAddress]);

  const pollForUpdatedStatus = useCallback(
    async (previousUpdatedAt: number | null) => {
      if (!shouldEnable || !userId) {
        throw new Error('Apple subscriptions not available');
      }

      const maxAttempts = 5;
      let delayMs = 2000;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const entitlement = await fetchBestServerEntitlement();
        const updatedAt = getEntitlementUpdatedAt(entitlement);

        if (previousUpdatedAt === null || (updatedAt && updatedAt > previousUpdatedAt)) {
          return applyEntitlementResponse(entitlement);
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

  const ensureServerUpdated = useCallback(
    async (entitlement?: ServerEntitlementPayload) => {
      const previousUpdatedAt = lastServerUpdateRef.current;
      const updatedAt = getEntitlementUpdatedAt(entitlement);

      if (updatedAt && (!previousUpdatedAt || updatedAt > previousUpdatedAt)) {
        return applyEntitlementResponse(entitlement);
      }

      if (!shouldEnable || !userId) {
        return applyEntitlementResponse(entitlement);
      }

      logWhenChanged(
        'iap.poll_backend_confirmation',
        '[IAP] Subscription timestamp did not advance, polling for backend confirmation'
      );

      try {
        return await pollForUpdatedStatus(previousUpdatedAt);
      } catch (pollError) {
        console.warn(
          '[IAP] Polling did not confirm subscription update, proceeding with optimistic state',
          pollError
        );
        return applyEntitlementResponse(entitlement);
      }
    },
    [applyEntitlementResponse, logWhenChanged, pollForUpdatedStatus, shouldEnable, userId]
  );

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

  useEffect(() => {
    settlePendingPurchaseRef.current = settlePendingPurchase;
  }, [settlePendingPurchase]);

  const beginPendingPurchaseVerification = useCallback(() => {
    if (!pendingPurchaseRef.current) {
      return;
    }

    pendingPurchaseRef.current.phase = 'verifying';
    if (pendingPurchaseRef.current.timeoutId) {
      clearTimeout(pendingPurchaseRef.current.timeoutId);
      pendingPurchaseRef.current.timeoutId = undefined;
    }
  }, []);

  const waitForPurchaseResult = useCallback(() => {
    if (pendingPurchaseRef.current) {
      console.warn('[IAP] Previous purchase promise still pending, forcing error');
      settlePendingPurchase('error');
    }

    return new Promise<PurchaseResult>((resolve) => {
      const timeoutId = setTimeout(() => {
        if (
          pendingPurchaseRef.current?.resolve === resolve &&
          pendingPurchaseRef.current.phase === 'waiting_for_storekit'
        ) {
          console.warn('[IAP] Purchase flow timed out without StoreKit response');
          pendingPurchaseRef.current = null;
          setError((prev) => prev ?? 'Purchase timed out. Please try again.');
          resolve('error');
        }
      }, 60000);

      pendingPurchaseRef.current = {
        resolve,
        timeoutId,
        phase: 'waiting_for_storekit',
      };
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

  const refresh = useCallback(async () => {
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
      debugLog('[IAP] Refreshing subscription status', { userId, shouldEnable });
      const entitlement = await fetchBestServerEntitlement();
      logWhenChanged(
        'iap.status_response',
        '[IAP] Subscription status response',
        (entitlement ?? {}) as Record<string, unknown>
      );
      applyEntitlementResponse(entitlement);
      setError(null);
    } catch (err: any) {
      console.error('[IAP] Failed to fetch subscription status', err);
      applyFallbackAppleProductIds();
      setError(err?.message || 'Unable to load subscription status');
    } finally {
      setChecking(false);
    }
  }, [
    shouldEnable,
    userId,
    fetchBestServerEntitlement,
    applyEntitlementResponse,
    applyFallbackAppleProductIds,
    logWhenChanged,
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

    debugLog('[IAP] Opening direct Stripe portal', { returnUrl });
    const result = await WebBrowser.openAuthSessionAsync(portalUrl, returnUrl);
    logWhenChanged('iap.portal_result', '[IAP] Stripe portal auth session result', {
      type: result.type,
    });
    await refresh();
  }, [logWhenChanged, refresh, signMessage, userId, walletAddress]);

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
        debugLog('[IAP] App foregrounded, refreshing direct subscription status');
        void refresh();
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
      setApprovedProductIds([]);
      setHasResolvedAppleProductIds(false);
      setError(null);
      setProductCatalog([]);
      setStoreKitReady(false);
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
        logWhenChanged('iap.skip_init', '[IAP] Skipping initConnection: already in progress/connected');
        return;
      }

      const maxAttempts = 2;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          connectionStateRef.current = 'connecting';
          logWhenChanged(
            attempt === 0 ? 'iap.init_connection' : 'iap.init_connection_retry',
            attempt === 0
              ? '[IAP] Initializing StoreKit connection…'
              : '[IAP] Retrying StoreKit connection…'
          );
          await initConnection();

          if (cancelled) {
            connectionStateRef.current = 'ended';
            await endConnection().catch((err) => {
              console.warn('[IAP] Failed to end StoreKit connection after cancelled init', err);
            });
            return;
          }

          connectionStateRef.current = 'connected';
          setStoreKitReady(true);
          setError((currentError) =>
            currentError === 'Failed to connect to App Store' ? null : currentError
          );
          return;
        } catch (err) {
          connectionStateRef.current = 'idle';
          setStoreKitReady(false);

          if (cancelled) {
            return;
          }

          if (attempt < maxAttempts - 1) {
            console.warn('[IAP] StoreKit init failed, retrying once', err);
            continue;
          }

          console.error('[IAP] Failed to initialize StoreKit', err);
          if (!hasStripeEntitlementRef.current) {
            setError('Failed to connect to App Store');
          }
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (connectionStateRef.current === 'connected') {
        connectionStateRef.current = 'ended';
        setStoreKitReady(false);
        endConnection().catch((err) => {
          console.warn('[IAP] Failed to end StoreKit connection', err);
        });
      } else {
        if (connectionStateRef.current === 'connecting') {
          connectionStateRef.current = 'idle';
        }
        logWhenChanged('iap.skip_end', '[IAP] Skipping endConnection (not connected)');
      }
    };
  }, [canUseApplePurchaseFlow, logWhenChanged]);

  useEffect(() => {
    if (!canUseApplePurchaseFlow || !storeKitReady) {
      return;
    }

    if (!hasResolvedAppleProductIds) {
      return;
    }

    const loadProducts = async () => {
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
        logWhenChanged('iap.products', '[IAP] Fetched StoreKit products:', {
          approvedProductIds: approvedProductIds.join(','),
          count: storeProducts?.length || 0,
          matchedCount: nextProductCatalog.length,
        });
        if (nextProductCatalog.length === 0) {
          if (!hasStripeEntitlementRef.current) {
            setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
          }
          return;
        }
        setError((currentError) =>
          currentError === APPLE_PRODUCTS_UNAVAILABLE_MESSAGE ? null : currentError
        );
      } catch (err) {
        console.error('[IAP] Failed to fetch StoreKit products', err);
        if (!hasStripeEntitlementRef.current) {
          setError('Failed to load App Store products');
        }
      }
    };

    void loadProducts();
  }, [
    approvedProductIds,
    canUseApplePurchaseFlow,
    hasResolvedAppleProductIds,
    logWhenChanged,
    storeKitReady,
  ]);

  const handlePurchaseVerification = useCallback(
    async (purchase: Purchase) => {
      if (
        !shouldEnable ||
        !userId ||
        !walletAddress ||
        !signMessage ||
        purchaseProcessingRef.current
      ) {
        return;
      }

      beginPendingPurchaseVerification();

      if (hasStripeEntitlement) {
        debugLog(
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
        debugLog('[IAP] Verifying purchase with backend', {
          transactionId: purchase.transactionId,
          productId: purchase.productId,
        });
        const token = appAccountTokenRef.current ?? undefined;

        // The backend validates StoreKit 2 JWS blobs; `purchaseToken` on iOS is
        // the legacy Base64 receipt, so we always fetch the signed transaction by ID.
        const transactionIdentifier =
          purchase.transactionId ||
          (purchase as Partial<Purchase> & {
            originalTransactionIdentifierIOS?: string | null;
          }).originalTransactionIdentifierIOS;
        // `getTransactionJwsIOS` expects the StoreKit SKU (product identifier), not the
        // numeric transaction id returned by StoreKit events.
        const storeKitSku = purchase.productId;

        if (!storeKitSku) {
          throw new Error(
            'Purchase payload missing product identifier. Please try again.'
          );
        }

        if (!transactionIdentifier) {
          console.warn(
            '[IAP] Purchase missing transaction identifier, proceeding with SKU only'
          );
        }

        debugLog('[IAP] Fetching StoreKit JWS', {
          sku: storeKitSku,
          transactionId: transactionIdentifier,
        });

        const signedTransaction = await getTransactionJwsIOS(storeKitSku);

        if (!signedTransaction || signedTransaction.split('.').length !== 3) {
          throw new Error(
            'Unable to load signed transaction for purchase. Please try again.'
          );
        }

        debugLog(
          '[IAP] Received transaction JWS (length)',
          signedTransaction.length
        );

        const entitlement = await verifyApplePurchase({
          userId,
          walletAddress,
          signMessage,
          signedTransaction,
          productId: purchase.productId,
          appAccountToken: token,
        });
        debugLog('[IAP] Backend verification response', entitlement);

        await ensureServerUpdated(entitlement);
        setError(null);
        await finishTransaction({ purchase, isConsumable: false });
        debugLog('[IAP] Finished transaction for', purchase.transactionId);
        settlePendingPurchase('success');
      } catch (err: any) {
        const parsedVerifyError =
          err instanceof BillingApiError ? parseAppleVerifyError(err.body) : null;

        if (err instanceof BillingApiError && err.status === 409) {
          if (parsedVerifyError?.expectedAppAccountToken) {
            const refreshedToken = parsedVerifyError.expectedAppAccountToken.trim();
            if (refreshedToken) {
              setAppAccountToken(refreshedToken);
              appAccountTokenRef.current = refreshedToken;
              persistResolvedAppAccountToken(refreshedToken);
              logWhenChanged(
                'iap.verify_expected_token',
                '[IAP] Apple verify returned a refreshed appAccountToken',
                {
                  productId: purchase.productId,
                }
              );
            }

            try {
              const latestEntitlement = await fetchBestServerEntitlement();
              applyEntitlementResponse(latestEntitlement);
            } catch (refreshError) {
              console.warn(
                '[IAP] Failed to refresh Apple billing context after token mismatch',
                refreshError
              );
            }

            setError(APPLE_CONTEXT_LOADING_MESSAGE);
            settlePendingPurchase('error');
            return;
          }

          logWhenChanged('iap.verify_409', '[IAP] Apple verify returned 409', {
            productId: purchase.productId,
          });
          try {
            await finishTransaction({ purchase, isConsumable: false });
          } catch (finishErr) {
            console.warn('[IAP] Failed to finish conflicted Apple purchase transaction', finishErr);
          }
          try {
            const latestEntitlement = await fetchBestServerEntitlement();
            applyEntitlementResponse(latestEntitlement);
            const latestStatus = mapEntitlementToSubscriptionStatus(latestEntitlement);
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
            console.error('[IAP] Failed to refresh subscription state after 409', refreshError);
            setError(refreshError?.message || 'Failed to refresh subscription state');
            settlePendingPurchase('error');
          }
          return;
        }
        if (err instanceof BillingApiError) {
          if (parsedVerifyError?.retryable) {
            logWhenChanged('iap.verify_retryable', '[IAP] Apple verify returned retryable error', {
              productId: purchase.productId,
              verificationStatus: parsedVerifyError.verificationStatus ?? null,
              environment: parsedVerifyError.environment ?? null,
            });
            try {
              await refresh();
            } catch (refreshError) {
              console.warn(
                '[IAP] Failed to refresh subscription state after retryable Apple verify error',
                refreshError
              );
            }
            setError(
              getAppleVerifyErrorMessage(parsedVerifyError) ??
                'Apple server verification is temporarily unavailable. Please try again shortly.'
            );
            settlePendingPurchase('error');
            return;
          }
        }
        console.error('[IAP] Failed to verify purchase', err);
        setError(
          (err instanceof BillingApiError
            ? getAppleVerifyErrorMessage(parseAppleVerifyError(err.body))
            : null) ??
            err?.message ??
            'Purchase verification failed'
        );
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
      signMessage,
      settlePendingPurchase,
      hasStripeEntitlement,
      ensureServerUpdated,
      beginPendingPurchaseVerification,
      applyEntitlementResponse,
      fetchBestServerEntitlement,
      logWhenChanged,
      persistResolvedAppAccountToken,
      refresh,
    ]
  );

  useEffect(() => {
    handlePurchaseVerificationRef.current = handlePurchaseVerification;
  }, [handlePurchaseVerification]);

  useEffect(() => {
    if (!shouldEnable || listenerStateRef.current.attached) {
      return;
    }

    listenerStateRef.current.attached = true;
    listenerStateRef.current.purchaseSub = purchaseUpdatedListener(async (purchase) => {
      if (!shouldEnableRef.current) {
        return;
      }
      debugLog('[IAP] Purchase updated event received', purchase);
      await handlePurchaseVerificationRef.current(purchase);
    });

    listenerStateRef.current.errorSub = purchaseErrorListener((err: PurchaseError) => {
      if (!shouldEnableRef.current) {
        return;
      }
      console.error('[IAP] Purchase error', err);
      if (isUserCancelledError(err)) {
        settlePendingPurchaseRef.current('cancelled');
        return;
      }
      setError(err.message);
      settlePendingPurchaseRef.current('error');
    });

    return () => {
      shouldEnableRef.current = false;
      // Avoid removing IAP listeners during teardown; removePurchaseErrorListener
      // can crash in the simulator when the native module is already tearing down.
    };
  }, [shouldEnable]);

  const subscribe = useCallback<
    UseSubscriptionReturn['subscribe']
  >(
    async (params) => {
      if (!shouldEnable || !userId) {
        throw new Error('Apple subscriptions not available');
      }

      if (hasStripeEntitlement) {
        try {
          debugLog(
            '[IAP] Stripe subscription detected – opening customer portal instead of Apple purchase'
          );
          await openStripePortal();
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

      if (!APPLE_IAP_ENABLED) {
        const message = 'Apple subscriptions are disabled in this build.';
        setError(message);
        throw new Error(message);
      }

      const tier = params?.tier ?? 'basic';
      if (!storeKitReady || !hasResolvedAppleProductIds) {
        setError(APPLE_PRODUCTS_LOADING_MESSAGE);
        throw new Error(APPLE_PRODUCTS_LOADING_MESSAGE);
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
        } catch (refreshError) {
          console.warn(
            '[IAP] Failed to refresh Apple billing context before purchase',
            refreshError
          );
        }
        token = appAccountTokenRef.current ?? undefined;
      }

      if (!token) {
        setError(APPLE_CONTEXT_LOADING_MESSAGE);
        return 'error';
      }

      setLoading(true);
      setError(null);
      const purchaseResultPromise = waitForPurchaseResult();

      try {
        debugLog('[IAP] Starting purchase', {
          tier,
          productId,
          hasToken: Boolean(token),
        });
        debugLog('[IAP] Selected StoreKit product ID for purchase', {
          tier,
          productId,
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
        debugLog('[IAP] requestPurchase invoked successfully');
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
      approvedProductIds,
      hasResolvedAppleProductIds,
      productCatalog,
      storeKitReady,
      refresh,
      waitForPurchaseResult,
      settlePendingPurchase,
      hasStripeEntitlement,
      openStripePortal,
    ]
  );

  const manageSubscription = useCallback(async () => {
    if (!shouldEnable) {
      throw new Error('Apple subscriptions not available');
    }

    // If the backend reports a Stripe subscription (e.g. existing web subscriber),
    // route management through the Stripe customer portal instead of Apple's UI.
    if (hasStripeEntitlement) {
      try {
        debugLog('[IAP] Stripe subscription detected, opening customer portal');
        await openStripePortal();
        return;
      } catch (err) {
        console.error('[IAP] Failed to open Stripe customer portal', err);
        throw err;
      }
    }

    try {
      await deepLinkToSubscriptions();
    } catch {
      console.warn('[IAP] Failed to deep link to subscriptions, using fallback');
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
      debugLog(
        '[IAP] Stripe subscription detected, skipping Apple purchase restore'
      );
      return;
    }

    setLoading(true);
    setError(null);

    try {
      debugLog('[IAP] Restoring purchases…');
      const purchases = await getAvailablePurchases();
      debugLog('[IAP] Available purchases from StoreKit:', purchases);
      const approvedProductIdSet = new Set(approvedProductIds);
      const matching = purchases.filter((purchase) =>
        approvedProductIdSet.has(purchase.productId)
      );

      if (!matching.length) {
        debugLog('[IAP] No matching Apple subscriptions to restore, refreshing status');
        await refresh();
        return;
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
        debugLog(
          '[IAP] Apple subscription already recorded and no newer transaction found; refreshing status only'
        );
        await refresh();
        return;
      }

      debugLog('[IAP] Restoring matching purchases', matching);
      const purchasesToReplay = [...matching].sort(
        (left, right) =>
          Number(left.transactionDate ?? 0) - Number(right.transactionDate ?? 0)
      );

      for (const purchase of purchasesToReplay) {
        await handlePurchaseVerification(purchase as Purchase);
      }

      await refresh();
    } catch (err: any) {
      console.error('[IAP] Failed to restore purchases', err);
      setError(err?.message || 'Restore failed');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [
    shouldEnable,
    userId,
    refresh,
    handlePurchaseVerification,
    hasStripeEntitlement,
    approvedProductIds,
    subscription,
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
