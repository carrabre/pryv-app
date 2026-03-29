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
  getEntitlementHasSubscription,
  getEntitlementUpdatedAt,
  mapEntitlementToSubscriptionStatus,
} from '@/subscriptions/normalize';
import {
  buildSubscriptionProductCatalog,
  getTierFromProductId,
} from '@/subscriptions/presentation';
import type {
  SubscriptionDiagnosticEntry,
  SubscriptionDiagnostics,
  UseSubscriptionOptions,
  UseSubscriptionReturn,
} from './useStripeSubscription';

type PurchaseResult = 'success' | 'cancelled' | 'error';
type PurchasePhase = 'idle' | 'waiting_for_storekit' | 'verifying';
type PurchaseVerificationOutcome = 'confirmed_paid' | 'sync_pending';
type StoreKitConnectionState = 'idle' | 'connecting' | 'connected' | 'ended';
type AppleVerificationDiagnosticContext = {
  transactionEnvironment: string | null;
  requestedEnvironment: string | null;
  detectedEnvironment: string | null;
  retriedEnvironment: string | null;
  attemptedEnvironments: string | null;
  verificationStatus: string | null;
};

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
const APPLE_BACKEND_URL_MISSING_MESSAGE =
  'Apple billing is not configured in this build. Subscription sync must use https://api.pryv.ai.';
const APPLE_BACKEND_URL_LOCAL_MESSAGE =
  'Apple IAP sync must use https://api.pryv.ai. This build is pointing to a local backend.';
const APPLE_ENVIRONMENT_UNSET_MESSAGE =
  'Apple billing is not configured correctly in this build. Set EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT to Sandbox for local/TestFlight or Production for App Store release builds.';
const APPLE_ENVIRONMENT_DEFAULTED_MESSAGE =
  'Apple billing environment is not set, so Pryv is defaulting verification to Sandbox. Set EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT explicitly before shipping.';
const FALLBACK_APPLE_PRODUCT_IDS = Object.values(TIER_TO_PRODUCT_ID);
const MAX_DIAGNOSTIC_EVENTS = 40;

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

const resolveEffectiveEntitlementState = (entitlement?: ServerEntitlementPayload) => {
  const subscription = mapEntitlementToSubscriptionStatus(entitlement);
  return {
    subscription,
    hasPaidAccess: Boolean(subscription.hasSubscription),
    updatedAt: getEntitlementUpdatedAt(entitlement),
  };
};

const sanitizeDiagnosticValue = (key: string, value: unknown) => {
  const normalizedKey = key.toLowerCase();

  if (value === undefined || value === null) {
    return null;
  }

  if (
    normalizedKey.includes('token') ||
    normalizedKey.includes('signature') ||
    normalizedKey.includes('wallet') ||
    normalizedKey.includes('userid')
  ) {
    return Boolean(value) ? '[present]' : '[missing]';
  }

  if (typeof value === 'boolean' || typeof value === 'number') {
    return value;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '(none)';
    }
    return value.map((item) => String(item)).join(', ');
  }

  return String(value).slice(0, 160);
};

const sanitizeDiagnosticDetails = (details?: Record<string, unknown>) => {
  if (!details) {
    return undefined;
  }

  const entries = Object.entries(details)
    .map(([key, value]) => [key, sanitizeDiagnosticValue(key, value)] as const)
    .filter(([, value]) => value !== '');

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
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

const emptyAppleVerificationDiagnosticContext: AppleVerificationDiagnosticContext = {
  transactionEnvironment: null,
  requestedEnvironment: null,
  detectedEnvironment: null,
  retriedEnvironment: null,
  attemptedEnvironments: null,
  verificationStatus: null,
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
  const [purchasePhase, setPurchasePhase] = useState<PurchasePhase>('idle');
  const [storeKitConnectionState, setStoreKitConnectionState] =
    useState<StoreKitConnectionState>('idle');
  const [diagnosticEvents, setDiagnosticEvents] = useState<
    readonly SubscriptionDiagnosticEntry[]
  >([]);
  const [appleVerificationDiagnosticContext, setAppleVerificationDiagnosticContext] =
    useState<AppleVerificationDiagnosticContext>(emptyAppleVerificationDiagnosticContext);
  const purchaseProcessingRef = useRef(false);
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
  const lastLogKeyRef = useRef<Record<string, string>>({});
  const diagnosticSequenceRef = useRef(0);

  const logWhenChanged = useCallback((key: string, message: string, payload?: Record<string, unknown>) => {
    const next = payload ? JSON.stringify(payload) : message;
    if (lastLogKeyRef.current[key] === next) {
      return;
    }
    lastLogKeyRef.current[key] = next;
    debugLog(message, ...(payload ? [payload] : []));
  }, []);
  const pushDiagnostic = useCallback(
    (
      level: SubscriptionDiagnosticEntry['level'],
      scope: string,
      message: string,
      details?: Record<string, unknown>
    ) => {
      const entry: SubscriptionDiagnosticEntry = {
        id: `iap-${Date.now()}-${diagnosticSequenceRef.current}`,
        timestamp: Date.now(),
        level,
        scope,
        message,
        details: sanitizeDiagnosticDetails(details),
      };
      diagnosticSequenceRef.current += 1;
      setDiagnosticEvents((current) => [...current, entry].slice(-MAX_DIAGNOSTIC_EVENTS));
    },
    []
  );
  const setConnectionState = useCallback((nextState: StoreKitConnectionState) => {
    connectionStateRef.current = nextState;
    setStoreKitConnectionState(nextState);
  }, []);
  const syncAppleVerificationDiagnosticContext = useCallback(
    ({
      parsedError,
      transactionEnvironment,
    }: {
      parsedError?: {
        attemptedEnvironments?: string[];
        detectedEnvironment?: string;
        requestedEnvironment?: string;
        retriedEnvironment?: string;
        verificationStatus?: string;
      } | null;
      transactionEnvironment?: string | null;
    }) => {
      setAppleVerificationDiagnosticContext((current) => ({
        transactionEnvironment:
          transactionEnvironment !== undefined
            ? transactionEnvironment
            : current.transactionEnvironment,
        requestedEnvironment: parsedError?.requestedEnvironment ?? null,
        detectedEnvironment: parsedError?.detectedEnvironment ?? null,
        retriedEnvironment: parsedError?.retriedEnvironment ?? null,
        attemptedEnvironments: parsedError?.attemptedEnvironments?.join(', ') ?? null,
        verificationStatus: parsedError?.verificationStatus ?? null,
      }));
    },
    []
  );
  const buildBackendDiagnosticDetails = useCallback(
    () => ({
      appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
      appleEnvironmentIsExplicit: APPLE_IAP_ENVIRONMENT_IS_EXPLICIT,
      environmentConfigError: appleEnvironmentConfigError,
      subscriptionApiBase: subscriptionApiTarget.baseUrl || null,
      subscriptionApiTarget: subscriptionApiTarget.target,
      isLoopbackBackend: subscriptionApiTarget.isLoopback,
      isMissingBackend: subscriptionApiTarget.isMissing,
    }),
    [
      DEFAULT_APPLE_ENVIRONMENT,
      appleEnvironmentConfigError,
      subscriptionApiTarget.baseUrl,
      subscriptionApiTarget.isLoopback,
      subscriptionApiTarget.isMissing,
      subscriptionApiTarget.target,
    ]
  );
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
        debugLog('[IAP] Purchase updated event received', purchase);
        pushDiagnostic('info', 'purchase', 'StoreKit purchase update event received', {
          productId: purchase.productId,
          transactionId: purchase.transactionId,
        });
        await handlePurchaseVerificationRef.current(purchase);
      });

      const errorSub = purchaseErrorListener((err: PurchaseError) => {
        if (!shouldEnableRef.current) {
          return;
        }
        console.error('[IAP] Purchase error', err);
        if (isUserCancelledError(err)) {
          pushDiagnostic('info', 'purchase', 'User cancelled the Apple purchase sheet', {
            code: err.code,
          });
          settlePendingPurchaseRef.current('cancelled');
          return;
        }
        pushDiagnostic('error', 'purchase', 'StoreKit reported a purchase error', {
          code: err.code,
          message: err.message,
        });
        setError(err.message);
        settlePendingPurchaseRef.current('error');
      });

      listenerStateRef.current = {
        attached: true,
        purchaseSub,
        errorSub,
      };
      setPurchaseListenersReady(true);
      pushDiagnostic('info', 'storekit', 'Attached StoreKit purchase listeners');
      setError((currentError) =>
        currentError === APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE ? null : currentError
      );
      return true;
    } catch (err) {
      console.error('[IAP] Failed to attach StoreKit purchase listeners', err);
      resetPurchaseListenerState();
      pushDiagnostic('error', 'storekit', 'Failed to attach StoreKit purchase listeners', {
        message: err instanceof Error ? err.message : String(err),
      });
      if (!hasStripeEntitlementRef.current) {
        setError(APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE);
      }
      return false;
    }
  }, [pushDiagnostic, resetPurchaseListenerState]);
  const pendingPurchaseRef = useRef<{
    phase: 'verifying' | 'waiting_for_storekit';
    resolve: (result: PurchaseResult) => void;
    timeoutId?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const nextForegroundRefreshShouldUseLiveRef = useRef(false);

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
    if (APPLE_IAP_ENVIRONMENT_IS_EXPLICIT || !isIos) {
      return;
    }

    pushDiagnostic(
      __DEV__ ? 'warn' : 'error',
      'config',
      __DEV__
        ? APPLE_ENVIRONMENT_DEFAULTED_MESSAGE
        : APPLE_ENVIRONMENT_UNSET_MESSAGE,
      {
        appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
        appleEnvironmentIsExplicit: APPLE_IAP_ENVIRONMENT_IS_EXPLICIT,
      }
    );
  }, [pushDiagnostic]);

  useEffect(() => {
    pushDiagnostic('info', 'hook', 'Apple IAP prerequisites evaluated', {
      enabled,
      shouldEnable,
      appleIapEnabled: APPLE_IAP_ENABLED,
      canUseApplePurchaseFlow,
      appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
      appleEnvironmentIsExplicit: APPLE_IAP_ENVIRONMENT_IS_EXPLICIT,
      hasUserId: Boolean(userId),
      hasWalletAddress: Boolean(walletAddress),
      hasSignMessage: Boolean(signMessage),
      subscriptionApiBase: subscriptionApiTarget.baseUrl || null,
      subscriptionApiTarget: subscriptionApiTarget.target,
      isLoopbackBackend: subscriptionApiTarget.isLoopback,
      isMissingBackend: subscriptionApiTarget.isMissing,
    });
  }, [
    canUseApplePurchaseFlow,
    enabled,
    DEFAULT_APPLE_ENVIRONMENT,
    pushDiagnostic,
    subscriptionApiTarget.baseUrl,
    subscriptionApiTarget.isLoopback,
    subscriptionApiTarget.isMissing,
    subscriptionApiTarget.target,
    shouldEnable,
    signMessage,
    userId,
    walletAddress,
  ]);

  useEffect(() => {
    pushDiagnostic('info', 'backend', 'Resolved Apple billing backend target', {
      subscriptionApiBase: subscriptionApiTarget.baseUrl || null,
      subscriptionApiTarget: subscriptionApiTarget.target,
      isLoopbackBackend: subscriptionApiTarget.isLoopback,
      isMissingBackend: subscriptionApiTarget.isMissing,
    });
  }, [
    pushDiagnostic,
    subscriptionApiTarget.baseUrl,
    subscriptionApiTarget.isLoopback,
    subscriptionApiTarget.isMissing,
    subscriptionApiTarget.target,
  ]);

  useEffect(() => {
    if (!shouldEnable || !appleBillingBackendError) {
      return;
    }

    pushDiagnostic(
      'error',
      'backend',
      'Apple billing backend target is invalid for subscription sync',
      {
        subscriptionApiBase: subscriptionApiTarget.baseUrl || null,
        subscriptionApiTarget: subscriptionApiTarget.target,
        isLoopbackBackend: subscriptionApiTarget.isLoopback,
        isMissingBackend: subscriptionApiTarget.isMissing,
      }
    );
  }, [
    appleBillingBackendError,
    pushDiagnostic,
    shouldEnable,
    subscriptionApiTarget.baseUrl,
    subscriptionApiTarget.isLoopback,
    subscriptionApiTarget.isMissing,
    subscriptionApiTarget.target,
  ]);

  useEffect(() => {
    if (!shouldEnable || !appleEnvironmentConfigError) {
      return;
    }

    pushDiagnostic(
      'error',
      'config',
      'Apple billing environment is missing for this release-style build',
      buildBackendDiagnosticDetails()
    );
  }, [
    appleEnvironmentConfigError,
    buildBackendDiagnosticDetails,
    pushDiagnostic,
    shouldEnable,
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
        pushDiagnostic('warn', 'token', 'Failed to persist Apple billing token', {
          message: err?.message ?? String(err),
        });
      });
    },
    [pushDiagnostic, userId]
  );

  const applyFallbackAppleProductIds = useCallback(() => {
    if (!canUseApplePurchaseFlow) {
      return;
    }

    setApprovedProductIds(FALLBACK_APPLE_PRODUCT_IDS);
    setHasResolvedAppleProductIds(true);
    pushDiagnostic('warn', 'products', 'Using fallback Apple product IDs', {
      approvedProductIds: FALLBACK_APPLE_PRODUCT_IDS,
      count: FALLBACK_APPLE_PRODUCT_IDS.length,
    });
  }, [canUseApplePurchaseFlow, pushDiagnostic]);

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
        pushDiagnostic('info', 'token', 'Loaded cached Apple billing token', {
          hasToken: true,
        });
        setAppAccountToken((current) => {
          const resolvedToken = current ?? token;
          appAccountTokenRef.current = resolvedToken;
          return resolvedToken;
        });
      })
      .catch((err) => {
        console.warn('[IAP] Failed to load cached appAccountToken', err);
        pushDiagnostic('warn', 'token', 'Failed to load cached Apple billing token', {
          message: err?.message ?? String(err),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [canUseApplePurchaseFlow, pushDiagnostic, userId]);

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
      pushDiagnostic('info', 'status', 'Applied subscription status from backend', {
        hasSubscription: getEntitlementHasSubscription(entitlement),
        provider: entitlement?.provider ?? null,
        status: entitlement?.status ?? null,
        approvedProductIds: nextApprovedProductIds,
        approvedProductCount: nextApprovedProductIds.length,
        hasAppAccountToken: Boolean(appleIapContext?.appAccountToken ?? appAccountTokenRef.current),
      });
      return entitlement;
    },
    [persistResolvedAppAccountToken, pushDiagnostic]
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

    pushDiagnostic('info', 'status', 'Requesting subscription status', {
      hasUserId: Boolean(userId),
      hasWalletAddress: Boolean(walletAddress),
    });
    const entitlement = await fetchSubscriptionStatus(
      userId,
      walletAddress,
      signMessage,
      options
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
    pushDiagnostic('info', 'status', 'Received subscription status', {
      branch: resolveEntitlementBranch(entitlement),
      hasSubscription: getEntitlementHasSubscription(entitlement),
      provider: entitlement?.provider ?? null,
      status: entitlement?.status ?? null,
      updatedAt: getEntitlementUpdatedAt(entitlement),
    });

    return entitlement;
  }, [
    appleBillingBackendError,
    logWhenChanged,
    pushDiagnostic,
    shouldEnable,
    signMessage,
    userId,
    walletAddress,
  ]);

  const pollForUpdatedStatus = useCallback(
    async (previousUpdatedAt: number | null): Promise<PurchaseVerificationOutcome> => {
      if (!shouldEnable || !userId) {
        throw new Error('Apple subscriptions not available');
      }

      const maxAttempts = 5;
      let delayMs = 2000;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        pushDiagnostic('info', 'status', 'Polling for backend subscription confirmation', {
          attempt: attempt + 1,
          maxAttempts,
          delayMs,
          previousUpdatedAt,
        });
        const entitlement = await fetchBestServerEntitlement();
        const resolvedEntitlement = resolveEffectiveEntitlementState(entitlement);

        if (resolvedEntitlement.hasPaidAccess) {
          pushDiagnostic('info', 'status', 'Backend confirmed paid subscription state', {
            previousUpdatedAt,
            updatedAt: resolvedEntitlement.updatedAt,
            provider: resolvedEntitlement.subscription.provider ?? null,
            tier: resolvedEntitlement.subscription.tier ?? null,
          });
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
    [applyEntitlementResponse, fetchBestServerEntitlement, pushDiagnostic, shouldEnable, userId]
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

      logWhenChanged(
        'iap.poll_backend_confirmation',
        '[IAP] Paid subscription state not yet confirmed, polling backend'
      );

      try {
        return await pollForUpdatedStatus(lastServerUpdateRef.current);
      } catch (pollError) {
        console.warn(
          '[IAP] Polling did not confirm a paid subscription state',
          pollError
        );
        pushDiagnostic(
          'warn',
          'status',
          'Backend confirmation did not resolve a paid subscription state',
          {
            message:
              pollError instanceof Error
                ? pollError.message
                : String(pollError),
          }
        );
        return 'sync_pending';
      }
    },
    [
      applyEntitlementResponse,
      logWhenChanged,
      pollForUpdatedStatus,
      pushDiagnostic,
      shouldEnable,
      userId,
    ]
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
      console.warn('[IAP] Previous purchase promise still pending, forcing error');
      pushDiagnostic(
        'warn',
        'purchase',
        'A previous Apple purchase was still pending; forcing it to settle before starting another'
      );
      settlePendingPurchase('error');
    }

    return new Promise<PurchaseResult>((resolve) => {
      setPurchasePhase('waiting_for_storekit');
      pushDiagnostic(
        'info',
        'purchase',
        'Waiting for StoreKit purchase update after requestPurchase'
      );
      const timeoutId = setTimeout(() => {
        if (
          pendingPurchaseRef.current?.resolve === resolve &&
          pendingPurchaseRef.current.phase === 'waiting_for_storekit'
        ) {
          console.warn('[IAP] Purchase flow timed out without StoreKit response');
          pendingPurchaseRef.current = null;
          setPurchasePhase('idle');
          pushDiagnostic(
            'error',
            'purchase',
            'Purchase timed out waiting for a StoreKit purchase update',
            {
              timeoutMs: 60000,
            }
          );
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
  }, [pushDiagnostic, settlePendingPurchase, setError]);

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
    pushDiagnostic('info', 'status', 'Refreshing subscription state', {
      liveRefresh: options.live === true,
    });
    try {
      debugLog('[IAP] Refreshing subscription status', { userId, shouldEnable });
      const entitlement = await fetchBestServerEntitlement(options);
      logWhenChanged(
        'iap.status_response',
        '[IAP] Subscription status response',
        (entitlement ?? {}) as Record<string, unknown>
      );
      applyEntitlementResponse(entitlement);
      syncAppleVerificationDiagnosticContext({ parsedError: null });
      setError(null);
    } catch (err: any) {
      const { message: appleBillingErrorMessage, parsedError } =
        resolveAppleBillingApiError(err);
      console.error('[IAP] Failed to fetch subscription status', err);
      applyFallbackAppleProductIds();
      syncAppleVerificationDiagnosticContext({ parsedError });
      pushDiagnostic('error', 'status', 'Failed to refresh subscription state', {
        message: appleBillingErrorMessage ?? err?.message ?? String(err),
        verificationStatus: parsedError?.verificationStatus ?? null,
        requestedEnvironment: parsedError?.requestedEnvironment ?? null,
        detectedEnvironment: parsedError?.detectedEnvironment ?? null,
        retriedEnvironment: parsedError?.retriedEnvironment ?? null,
        attemptedEnvironments: parsedError?.attemptedEnvironments?.join(', ') ?? null,
      });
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
    logWhenChanged,
    pushDiagnostic,
    syncAppleVerificationDiagnosticContext,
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
    await refresh({ live: true });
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
        const shouldUseLiveRefresh = nextForegroundRefreshShouldUseLiveRef.current;
        nextForegroundRefreshShouldUseLiveRef.current = false;
        debugLog('[IAP] App foregrounded, refreshing direct subscription status', {
          liveRefresh: shouldUseLiveRefresh,
        });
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
      setDiagnosticEvents([]);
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
        logWhenChanged('iap.skip_init', '[IAP] Skipping initConnection: already in progress/connected');
        return;
      }

      const maxAttempts = 2;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          setConnectionState('connecting');
          pushDiagnostic(
            attempt === 0 ? 'info' : 'warn',
            'storekit',
            attempt === 0
              ? 'Initializing StoreKit connection'
              : 'Retrying StoreKit connection after an earlier failure',
            {
              attempt: attempt + 1,
              maxAttempts,
            }
          );
          logWhenChanged(
            attempt === 0 ? 'iap.init_connection' : 'iap.init_connection_retry',
            attempt === 0
              ? '[IAP] Initializing StoreKit connection…'
              : '[IAP] Retrying StoreKit connection…'
          );
          await initConnection();

          if (cancelled) {
            setConnectionState('ended');
            await endConnection().catch((err) => {
              console.warn('[IAP] Failed to end StoreKit connection after cancelled init', err);
              pushDiagnostic(
                'warn',
                'storekit',
                'Failed to close StoreKit after a cancelled init',
                {
                  message: err?.message ?? String(err),
                }
              );
            });
            return;
          }

          setConnectionState('connected');
          attachPurchaseListeners();
          setStoreKitReady(true);
          pushDiagnostic('info', 'storekit', 'StoreKit connection ready');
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
            console.warn('[IAP] StoreKit init failed, retrying once', err);
            pushDiagnostic('warn', 'storekit', 'StoreKit init failed; retrying once', {
              message: err instanceof Error ? err.message : String(err),
            });
            continue;
          }

          console.error('[IAP] Failed to initialize StoreKit', err);
          pushDiagnostic('error', 'storekit', 'Failed to initialize StoreKit', {
            message: err instanceof Error ? err.message : String(err),
          });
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
        endConnection().catch((err) => {
          console.warn('[IAP] Failed to end StoreKit connection', err);
          pushDiagnostic('warn', 'storekit', 'Failed to end StoreKit connection', {
            message: err?.message ?? String(err),
          });
        });
      } else {
        if (connectionStateRef.current === 'connecting') {
          setConnectionState('idle');
        }
        logWhenChanged('iap.skip_end', '[IAP] Skipping endConnection (not connected)');
      }
    };
  }, [
    attachPurchaseListeners,
    canUseApplePurchaseFlow,
    logWhenChanged,
    pushDiagnostic,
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
        pushDiagnostic(
          'error',
          'products',
          'Blocked loading App Store subscription products because the billing backend target is invalid',
          buildBackendDiagnosticDetails()
        );
        if (!hasStripeEntitlementRef.current) {
          setError(appleBillingBackendError);
        }
        return;
      }

      if (approvedProductIds.length === 0) {
        setProductCatalog([]);
        pushDiagnostic('warn', 'products', 'No approved Apple product IDs available', {
          approvedProductCount: 0,
        });
        if (!hasStripeEntitlementRef.current) {
          setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
        }
        return;
      }

      try {
        pushDiagnostic('info', 'products', 'Loading App Store subscription products', {
          approvedProductIds,
          approvedProductCount: approvedProductIds.length,
        });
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
        pushDiagnostic('info', 'products', 'Loaded App Store subscription products', {
          storeProductCount: storeProducts?.length || 0,
          matchedCount: nextProductCatalog.length,
          loadedProductIds: nextProductCatalog.map((product) => product.productId),
        });
        if (nextProductCatalog.length === 0) {
          if (!hasStripeEntitlementRef.current) {
            setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
          }
          pushDiagnostic(
            'warn',
            'products',
            'App Store returned no backend-approved subscription products',
            {
              approvedProductIds,
            }
          );
          return;
        }
        setError((currentError) =>
          currentError === APPLE_PRODUCTS_UNAVAILABLE_MESSAGE ? null : currentError
        );
      } catch (err) {
        console.error('[IAP] Failed to fetch StoreKit products', err);
        pushDiagnostic('error', 'products', 'Failed to load App Store subscription products', {
          message: err instanceof Error ? err.message : String(err),
        });
        if (!hasStripeEntitlementRef.current) {
          setError('Failed to load App Store products');
        }
      }
    };

    void loadProducts();
  }, [
    appleBillingBackendError,
    approvedProductIds,
    buildBackendDiagnosticDetails,
    canUseApplePurchaseFlow,
    hasResolvedAppleProductIds,
    logWhenChanged,
    pushDiagnostic,
    storeKitReady,
  ]);

  const handlePurchaseVerification = useCallback(
    async (purchase: Purchase) => {
      if (!shouldEnable || !userId || !walletAddress || !signMessage) {
        pushDiagnostic('warn', 'purchase', 'Ignoring StoreKit purchase update because auth is unavailable', {
          hasUserId: Boolean(userId),
          hasWalletAddress: Boolean(walletAddress),
          hasSignMessage: Boolean(signMessage),
        });
        return;
      }

      if (purchaseProcessingRef.current) {
        pushDiagnostic('warn', 'purchase', 'Ignoring StoreKit purchase update while another verification is running', {
          productId: purchase.productId,
          transactionId: purchase.transactionId,
        });
        return;
      }

      beginPendingPurchaseVerification();

      if (hasStripeEntitlement) {
        debugLog(
          '[IAP] Stripe subscription detected, ignoring StoreKit purchase update'
        );
        pushDiagnostic(
          'info',
          'purchase',
          'Ignoring StoreKit purchase update because Stripe already owns billing',
          {
            productId: purchase.productId,
            transactionId: purchase.transactionId,
          }
        );
        settlePendingPurchase('success');
        try {
          await finishTransaction({ purchase, isConsumable: false });
        } catch (finishErr) {
          console.warn(
            '[IAP] Failed to finish ignored Apple purchase transaction',
            finishErr
          );
          pushDiagnostic(
            'warn',
            'purchase',
            'Failed to finish ignored Apple purchase transaction',
            {
              message:
                finishErr instanceof Error
                  ? finishErr.message
                  : String(finishErr),
            }
          );
        }
        return;
      }

      if (appleBillingConfigError) {
        pushDiagnostic(
          'error',
          'purchase',
          'Ignoring StoreKit purchase update because Apple billing is misconfigured',
          buildBackendDiagnosticDetails()
        );
        setError(appleBillingConfigError);
        settlePendingPurchase('error');
        return;
      }

      purchaseProcessingRef.current = true;
      setLoading(true);

      try {
        const transactionEnvironment = getRawApplePurchaseEnvironment(purchase);
        const verificationEnvironment = resolveApplePurchaseVerificationEnvironment(
          purchase,
          DEFAULT_APPLE_ENVIRONMENT
        );
        syncAppleVerificationDiagnosticContext({
          parsedError: null,
          transactionEnvironment,
        });
        pushDiagnostic('info', 'purchase', 'Verifying Apple purchase with backend', {
          appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
          effectiveAppleEnvironment: verificationEnvironment,
          productId: purchase.productId,
          transactionEnvironment,
          transactionId: purchase.transactionId,
        });
        debugLog('[IAP] Verifying purchase with backend', {
          effectiveAppleEnvironment: verificationEnvironment,
          transactionId: purchase.transactionId,
          transactionEnvironment,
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
          pushDiagnostic(
            'warn',
            'purchase',
            'Purchase update did not include a transaction identifier; proceeding with SKU only',
            {
              productId: purchase.productId,
            }
          );
        }

        pushDiagnostic('info', 'purchase', 'Loading signed StoreKit transaction JWS', {
          productId: storeKitSku,
          transactionId: transactionIdentifier ?? null,
        });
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
        pushDiagnostic('info', 'purchase', 'Loaded signed StoreKit transaction JWS', {
          productId: storeKitSku,
          jwsLength: signedTransaction.length,
        });

        const entitlement = await verifyApplePurchase({
          userId,
          walletAddress,
          signMessage,
          environment: verificationEnvironment,
          signedTransaction,
          productId: purchase.productId,
          appAccountToken: token,
        });
        debugLog('[IAP] Backend verification response', entitlement);
        pushDiagnostic('info', 'purchase', 'Backend verified Apple purchase', {
          productId: purchase.productId,
          provider: entitlement?.provider ?? null,
          status: entitlement?.status ?? null,
          tier: entitlement?.tier ?? null,
        });

        const verificationOutcome = await confirmPaidServerEntitlement(entitlement);
        await finishTransaction({ purchase, isConsumable: false });
        debugLog('[IAP] Finished transaction for', purchase.transactionId);
        pushDiagnostic('info', 'purchase', 'Finished StoreKit transaction', {
          productId: purchase.productId,
          transactionId: purchase.transactionId,
        });

        if (verificationOutcome === 'confirmed_paid') {
          setError(null);
          pushDiagnostic('info', 'purchase', 'Backend subscription state refreshed after purchase', {
            productId: purchase.productId,
          });
          settlePendingPurchase('success');
          return;
        }

        setError(APPLE_PURCHASE_SYNC_PENDING_MESSAGE);
        pushDiagnostic(
          'warn',
          'purchase',
          'Apple purchase completed, but Pryv has not confirmed a paid entitlement yet',
          {
            productId: purchase.productId,
          }
        );
        settlePendingPurchase('error');
        return;
      } catch (err: any) {
        const transactionEnvironment = getRawApplePurchaseEnvironment(purchase);
        const { message: appleBillingErrorMessage, parsedError } =
          resolveAppleBillingApiError(err);
        syncAppleVerificationDiagnosticContext({
          parsedError,
          transactionEnvironment,
        });

        if (err instanceof BillingApiError && err.status === 409) {
          if (parsedError?.expectedAppAccountToken) {
            const refreshedToken = parsedError.expectedAppAccountToken.trim();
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
              pushDiagnostic(
                'warn',
                'purchase',
                'Backend requested a refreshed Apple billing token before verification can continue',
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
          pushDiagnostic(
            'warn',
            'purchase',
            'Apple verification returned a conflict; refreshing subscription state',
            {
              productId: purchase.productId,
            }
          );
          try {
            await finishTransaction({ purchase, isConsumable: false });
          } catch (finishErr) {
            console.warn('[IAP] Failed to finish conflicted Apple purchase transaction', finishErr);
            pushDiagnostic(
              'warn',
              'purchase',
              'Failed to finish conflicted Apple purchase transaction',
              {
                message:
                  finishErr instanceof Error
                    ? finishErr.message
                    : String(finishErr),
              }
            );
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
            pushDiagnostic('error', 'purchase', 'Failed to refresh subscription state after Apple conflict', {
              message: refreshError?.message ?? String(refreshError),
            });
            setError(refreshError?.message || 'Failed to refresh subscription state');
            settlePendingPurchase('error');
          }
          return;
        }
        if (err instanceof BillingApiError) {
          if (parsedError?.retryable) {
            logWhenChanged('iap.verify_retryable', '[IAP] Apple verify returned retryable error', {
              productId: purchase.productId,
              transactionEnvironment,
              verificationStatus: parsedError.verificationStatus ?? null,
              environment: parsedError.environment ?? null,
              requestedEnvironment: parsedError.requestedEnvironment ?? null,
              detectedEnvironment: parsedError.detectedEnvironment ?? null,
              retriedEnvironment: parsedError.retriedEnvironment ?? null,
              attemptedEnvironments:
                parsedError.attemptedEnvironments?.join(', ') ?? null,
            });
            pushDiagnostic(
              'error',
              'purchase',
              'Apple verification is temporarily unavailable',
              {
                productId: purchase.productId,
                transactionEnvironment,
                verificationStatus: parsedError.verificationStatus ?? null,
                environment: parsedError.environment ?? null,
                requestedEnvironment: parsedError.requestedEnvironment ?? null,
                detectedEnvironment: parsedError.detectedEnvironment ?? null,
                retriedEnvironment: parsedError.retriedEnvironment ?? null,
                attemptedEnvironments:
                  parsedError.attemptedEnvironments?.join(', ') ?? null,
              }
            );
            try {
              await refresh();
            } catch (refreshError) {
              console.warn(
                '[IAP] Failed to refresh subscription state after retryable Apple verify error',
                refreshError
              );
              pushDiagnostic(
                'warn',
                'purchase',
                'Failed to refresh subscription state after a retryable Apple verify error',
                {
                  message:
                    refreshError instanceof Error
                      ? refreshError.message
                      : String(refreshError),
                }
              );
            }
            setError(
              appleBillingErrorMessage ??
                'Apple server verification is temporarily unavailable. Please try again shortly.'
            );
            settlePendingPurchase('error');
            return;
          }
        }
        console.error('[IAP] Failed to verify purchase', err);
        pushDiagnostic('error', 'purchase', 'Apple purchase verification failed', {
          productId: purchase.productId,
          message: appleBillingErrorMessage ?? err?.message ?? 'Purchase verification failed',
          transactionEnvironment,
          verificationStatus: parsedError?.verificationStatus ?? null,
          environment: parsedError?.environment ?? null,
          requestedEnvironment: parsedError?.requestedEnvironment ?? null,
          detectedEnvironment: parsedError?.detectedEnvironment ?? null,
          retriedEnvironment: parsedError?.retriedEnvironment ?? null,
          attemptedEnvironments:
            parsedError?.attemptedEnvironments?.join(', ') ?? null,
        });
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
      buildBackendDiagnosticDetails,
      fetchBestServerEntitlement,
      logWhenChanged,
      persistResolvedAppAccountToken,
      pushDiagnostic,
      refresh,
    ]
  );

  useEffect(() => {
    handlePurchaseVerificationRef.current = handlePurchaseVerification;
  }, [handlePurchaseVerification]);

  const subscribe = useCallback<
    UseSubscriptionReturn['subscribe']
  >(
    async (params) => {
      if (!shouldEnable || !userId) {
        pushDiagnostic('error', 'purchase', 'Apple purchase blocked because billing is unavailable', {
          hasUserId: Boolean(userId),
          shouldEnable,
        });
        throw new Error('Apple subscriptions not available');
      }

      const localSubscriptionMessage = subscription?.hasSubscription
        ? getExistingSubscriptionMessage(subscription.provider)
        : null;

      if (localSubscriptionMessage) {
        pushDiagnostic(
          'warn',
          'purchase',
          'Blocked Apple purchase because the account already has an active subscription',
          {
            provider: subscription?.provider ?? null,
            source: 'local_state',
          }
        );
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
          pushDiagnostic(
            'warn',
            'purchase',
            'Blocked Apple purchase because the server already reports a paid subscription',
            {
              provider: latestStatus.provider ?? null,
              source: 'server_refresh',
            }
          );
          setError(existingSubscriptionMessage);
          throw new Error(existingSubscriptionMessage);
        }
      } catch (preflightError: any) {
        if (isExistingSubscriptionErrorMessage(preflightError?.message)) {
          throw preflightError;
        }

        console.warn(
          '[IAP] Failed to preflight active subscription state before purchase',
          preflightError
        );
        pushDiagnostic(
          'warn',
          'purchase',
          'Could not confirm the latest subscription state before starting Apple checkout',
          {
            message: preflightError?.message ?? String(preflightError),
          }
        );
      }

      if (!APPLE_IAP_ENABLED) {
        const message = 'Apple subscriptions are disabled in this build.';
        pushDiagnostic('error', 'purchase', message);
        setError(message);
        throw new Error(message);
      }

      if (appleBillingConfigError) {
        pushDiagnostic(
          'error',
          'purchase',
          'Apple purchase blocked because Apple billing is misconfigured',
          buildBackendDiagnosticDetails()
        );
        setError(appleBillingConfigError);
        throw new Error(appleBillingConfigError);
      }

      const tier = params?.tier ?? 'basic';
      if (!storeKitReady || !hasResolvedAppleProductIds) {
        pushDiagnostic(
          'warn',
          'purchase',
          'Apple purchase blocked while App Store products are still loading',
          {
            storeKitReady,
            hasResolvedAppleProductIds,
          }
        );
        setError(APPLE_PRODUCTS_LOADING_MESSAGE);
        throw new Error(APPLE_PRODUCTS_LOADING_MESSAGE);
      }

      if (!purchaseListenersReady) {
        pushDiagnostic(
          'error',
          'purchase',
          'Apple purchase blocked because StoreKit purchase listeners are not ready',
          {
            storeKitReady,
            storeKitConnection: connectionStateRef.current,
          }
        );
        setError(APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE);
        throw new Error(APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE);
      }

      if (approvedProductIds.length === 0) {
        pushDiagnostic('error', 'purchase', 'Apple purchase blocked because no approved products were resolved', {
          approvedProductCount: 0,
        });
        setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
        throw new Error(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
      }

      const productId = getApplePurchaseProductId({
        approvedProductIds,
        productCatalog,
        tier,
      });
      if (!productId) {
        pushDiagnostic(
          'error',
          'purchase',
          'Apple purchase blocked because the selected plan is missing from the App Store catalog',
          {
            tier,
            approvedProductIds,
            loadedProductIds: productCatalog.map((product) => product.productId),
          }
        );
        setError(APPLE_PLAN_UNAVAILABLE_MESSAGE);
        throw new Error(APPLE_PLAN_UNAVAILABLE_MESSAGE);
      }

      let token = appAccountTokenRef.current ?? undefined;
      if (!token) {
        pushDiagnostic('info', 'purchase', 'Refreshing Apple billing context before purchase', {
          tier,
          productId,
        });
        try {
          await refresh();
        } catch (refreshError) {
          console.warn(
            '[IAP] Failed to refresh Apple billing context before purchase',
            refreshError
          );
          pushDiagnostic('warn', 'purchase', 'Failed to refresh Apple billing context before purchase', {
            message:
              refreshError instanceof Error
                ? refreshError.message
                : String(refreshError),
          });
        }
        token = appAccountTokenRef.current ?? undefined;
      }

      if (!token) {
        pushDiagnostic(
          'error',
          'purchase',
          'Apple purchase blocked because appAccountToken is still missing',
          {
            tier,
            productId,
          }
        );
        setError(APPLE_CONTEXT_LOADING_MESSAGE);
        return 'error';
      }

      setLoading(true);
      setError(null);
      const purchaseResultPromise = waitForPurchaseResult();

      try {
        pushDiagnostic('info', 'purchase', 'Starting Apple purchase request', {
          tier,
          productId,
          hasAppAccountToken: Boolean(token),
        });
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
            apple: {
              sku: productId,
              appAccountToken: token,
              andDangerouslyFinishTransactionAutomatically: false,
            },
          },
        });
        debugLog('[IAP] requestPurchase invoked successfully');
        pushDiagnostic('info', 'purchase', 'requestPurchase invoked successfully', {
          tier,
          productId,
        });
        const outcome = await purchaseResultPromise;
        return outcome;
      } catch (err: any) {
        console.error('[IAP] Failed to start purchase', err);
        if (err?.code === 'E_USER_CANCELLED') {
          pushDiagnostic('info', 'purchase', 'User cancelled Apple purchase before StoreKit update', {
            tier,
            productId,
          });
          settlePendingPurchase('cancelled');
          await purchaseResultPromise;
          return 'cancelled';
        }
        settlePendingPurchase('error');
        pushDiagnostic('error', 'purchase', 'Failed to start Apple purchase request', {
          tier,
          productId,
          message: err?.message ?? String(err),
        });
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
      buildBackendDiagnosticDetails,
      fetchBestServerEntitlement,
      hasResolvedAppleProductIds,
      purchaseListenersReady,
      productCatalog,
      settlePendingPurchase,
      storeKitReady,
      pushDiagnostic,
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
      nextForegroundRefreshShouldUseLiveRef.current = true;
      await deepLinkToSubscriptions();
    } catch {
      console.warn('[IAP] Failed to deep link to subscriptions, using fallback');
      await Linking.openURL(fallbackManageUrl);
    }
  }, [shouldEnable, hasStripeEntitlement, openStripePortal]);

  const restorePurchases = useCallback(async () => {
    if (!shouldEnable || !userId) {
      pushDiagnostic('error', 'restore', 'Restore blocked because Apple billing is unavailable', {
        hasUserId: Boolean(userId),
        shouldEnable,
      });
      throw new Error('Apple subscriptions not available');
    }

    if (!APPLE_IAP_ENABLED) {
      pushDiagnostic('error', 'restore', 'Restore blocked because Apple subscriptions are disabled');
      throw new Error('Apple subscriptions are disabled in this build.');
    }

    if (hasStripeEntitlement) {
      debugLog(
        '[IAP] Stripe subscription detected, skipping Apple purchase restore'
      );
      pushDiagnostic(
        'info',
        'restore',
        'Skipping Apple restore because Stripe already owns billing'
      );
      return;
    }

    if (appleBillingConfigError) {
      pushDiagnostic(
        'error',
        'restore',
        'Restore blocked because Apple billing is misconfigured',
        buildBackendDiagnosticDetails()
      );
      setError(appleBillingConfigError);
      throw new Error(appleBillingConfigError);
    }

    setLoading(true);
    setError(null);

    try {
      debugLog('[IAP] Restoring purchases…');
      pushDiagnostic('info', 'restore', 'Loading available Apple purchases for restore');
      const purchases = await getAvailablePurchases();
      debugLog('[IAP] Available purchases from StoreKit:', purchases);
      pushDiagnostic('info', 'restore', 'Loaded available Apple purchases', {
        purchaseCount: purchases.length,
      });
      const approvedProductIdSet = new Set(approvedProductIds);
      const matching = purchases.filter((purchase) =>
        approvedProductIdSet.has(purchase.productId)
      );

      if (!matching.length) {
        debugLog('[IAP] No matching Apple subscriptions to restore, refreshing status');
        pushDiagnostic('warn', 'restore', 'No matching approved Apple purchases were found to restore', {
          approvedProductIds,
          purchaseCount: purchases.length,
        });
        await refresh({ live: true });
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
        pushDiagnostic(
          'info',
          'restore',
          'Skipping purchase replay because subscription state already looks current',
          {
            latestTransactionDate: latestTx,
            lastSubscriptionUpdate: lastUpdate,
          }
        );
        await refresh({ live: true });
        return;
      }

      debugLog('[IAP] Restoring matching purchases', matching);
      pushDiagnostic('info', 'restore', 'Replaying restored Apple purchases', {
        matchingCount: matching.length,
        productIds: matching.map((purchase) => purchase.productId),
      });
      const purchasesToReplay = [...matching].sort(
        (left, right) =>
          Number(left.transactionDate ?? 0) - Number(right.transactionDate ?? 0)
      );

      for (const purchase of purchasesToReplay) {
        await handlePurchaseVerification(purchase as Purchase);
      }

      await refresh({ live: true });
      pushDiagnostic('info', 'restore', 'Restore purchases completed');
    } catch (err: any) {
      const { message: appleBillingErrorMessage, parsedError } =
        resolveAppleBillingApiError(err);
      syncAppleVerificationDiagnosticContext({ parsedError });
      console.error('[IAP] Failed to restore purchases', err);
      pushDiagnostic('error', 'restore', 'Restore purchases failed', {
        message: appleBillingErrorMessage ?? err?.message ?? String(err),
        verificationStatus: parsedError?.verificationStatus ?? null,
        requestedEnvironment: parsedError?.requestedEnvironment ?? null,
        detectedEnvironment: parsedError?.detectedEnvironment ?? null,
        retriedEnvironment: parsedError?.retriedEnvironment ?? null,
        attemptedEnvironments: parsedError?.attemptedEnvironments?.join(', ') ?? null,
      });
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
    buildBackendDiagnosticDetails,
    handlePurchaseVerification,
    hasStripeEntitlement,
    approvedProductIds,
    pushDiagnostic,
    subscription,
    syncAppleVerificationDiagnosticContext,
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

  const diagnostics: SubscriptionDiagnostics = useMemo(
    () => ({
      summary: {
        hookEnabled: enabled,
        shouldEnable,
        canUseApplePurchaseFlow,
        appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
        appleEnvironmentIsExplicit: APPLE_IAP_ENVIRONMENT_IS_EXPLICIT,
        transactionEnvironment:
          appleVerificationDiagnosticContext.transactionEnvironment ?? null,
        requestedEnvironment:
          appleVerificationDiagnosticContext.requestedEnvironment ?? null,
        detectedEnvironment:
          appleVerificationDiagnosticContext.detectedEnvironment ?? null,
        retriedEnvironment:
          appleVerificationDiagnosticContext.retriedEnvironment ?? null,
        attemptedEnvironments:
          appleVerificationDiagnosticContext.attemptedEnvironments ?? null,
        verificationStatus:
          appleVerificationDiagnosticContext.verificationStatus ?? null,
        subscriptionApiBase: subscriptionApiTarget.baseUrl || null,
        subscriptionApiTarget: subscriptionApiTarget.target,
        isLoopbackBackend: subscriptionApiTarget.isLoopback,
        isMissingBackend: subscriptionApiTarget.isMissing,
        environmentConfigError: appleEnvironmentConfigError,
        hasUserId: Boolean(userId),
        hasWalletAddress: Boolean(walletAddress),
        hasSignMessage: Boolean(signMessage),
        storeKitConnection: storeKitConnectionState,
        storeKitReady,
        purchaseListenersReady,
        purchasePhase,
        hasResolvedAppleProductIds,
        approvedProductCount: approvedProductIds.length,
        approvedProductIds:
          approvedProductIds.length > 0 ? approvedProductIds.join(', ') : '(none)',
        loadedProductCount: productCatalog.length,
        loadedProductIds:
          productCatalog.length > 0
            ? productCatalog.map((product) => product.productId).join(', ')
            : '(none)',
        hasAppAccountToken: Boolean(appAccountToken),
        loading,
        checking,
        hasSubscription: Boolean(subscription?.hasSubscription),
        subscriptionProvider: subscription?.provider ?? null,
        subscriptionStatus: subscription?.status ?? null,
        backendTargetError: appleBillingBackendError ?? null,
        billingConfigError: appleBillingConfigError ?? null,
        lastError: error ?? null,
      },
      events: diagnosticEvents,
    }),
    [
      enabled,
      shouldEnable,
      canUseApplePurchaseFlow,
      DEFAULT_APPLE_ENVIRONMENT,
      appleVerificationDiagnosticContext,
      appleEnvironmentConfigError,
      appleBillingConfigError,
      subscriptionApiTarget.baseUrl,
      subscriptionApiTarget.isLoopback,
      subscriptionApiTarget.isMissing,
      subscriptionApiTarget.target,
      userId,
      walletAddress,
      signMessage,
      storeKitConnectionState,
      storeKitReady,
      purchaseListenersReady,
      purchasePhase,
      hasResolvedAppleProductIds,
      approvedProductIds,
      productCatalog,
      appAccountToken,
      loading,
      checking,
      subscription,
      appleBillingBackendError,
      error,
      diagnosticEvents,
    ]
  );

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
      diagnostics,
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
    diagnostics,
    status: legacyStatus,
    isLoading: loading || checking,
    subscribe,
    manageSubscription,
    refresh,
    restorePurchases: APPLE_IAP_ENABLED ? restorePurchases : undefined,
  };
}
