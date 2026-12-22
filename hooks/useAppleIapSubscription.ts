import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  currentEntitlementIOS,
  deepLinkToSubscriptions,
  endConnection,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  getTransactionJwsIOS,
  initConnection,
  isUserCancelledError,
  latestTransactionIOS,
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
  APPLE_IAP_DEBUG_PANEL_ENABLED,
  APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  DEFAULT_APPLE_ENVIRONMENT,
  getExistingSubscriptionMessage,
  isAppleIapLocalBackendAllowed,
  isAppleIapSandboxForcePurchaseFlowEnabled,
  isExistingSubscriptionErrorMessage,
  normalizeAppleEnvironment,
  STRIPE_PORTAL_RETURN_URL,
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
  createAppleIapDebugSession,
  formatAppleIapDebugLabel,
  readAppleIapDebugEvents,
  recordAppleIapDebugEvent,
  type AppleIapDebugLevel,
  type AppleIapDebugState,
} from '@/subscriptions/appleIapDebug';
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
const APPLE_PURCHASE_UPDATE_TIMEOUT_MS = 25000;
const APPLE_RESTORE_EXISTING_PURCHASE_MESSAGE =
  'Restoring your existing Apple subscription...';
const APPLE_ALREADY_OWNED_NO_RESTORE_MESSAGE =
  'Apple says this subscription is already owned, but no matching active purchase was available to restore. ' +
  'Open Manage on Apple to confirm the subscription, then refresh.';
const APPLE_BACKEND_URL_MISSING_MESSAGE =
  'Apple billing is not configured in this build. Subscription sync must use https://dev.pryv.ai for Sandbox or https://api.pryv.ai for Production.';
const APPLE_BACKEND_URL_LOCAL_MESSAGE =
  'Apple IAP sync must use a public Pryv billing backend. Use https://dev.pryv.ai for Sandbox or https://api.pryv.ai for Production.';
const APPLE_ENVIRONMENT_UNSET_MESSAGE =
  'Apple billing is not configured correctly in this build. Set EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT to Sandbox for local/TestFlight or Production for App Store release builds.';
const FALLBACK_APPLE_PRODUCT_IDS = Object.values(TIER_TO_PRODUCT_ID);

type ServerEntitlementPayload = SubscriptionStatusResponse | null;

const summarizePurchaseValue = (value: unknown): Record<string, unknown> => {
  if (Array.isArray(value)) {
    return {
      kind: 'array',
      count: value.length,
      productIds: value
        .map((item) =>
          item && typeof item === 'object'
            ? (item as { productId?: unknown }).productId
            : undefined
        )
        .filter((productId): productId is string => typeof productId === 'string'),
    };
  }

  if (value && typeof value === 'object') {
    const purchase = value as {
      productId?: unknown;
      transactionId?: unknown;
      transactionDate?: unknown;
    };
    return {
      kind: 'object',
      productId: purchase.productId,
      hasTransactionId: typeof purchase.transactionId === 'string',
      hasTransactionDate:
        typeof purchase.transactionDate === 'string' ||
        typeof purchase.transactionDate === 'number',
    };
  }

  return {
    kind: value === null ? 'null' : typeof value,
    value:
      value == null || typeof value === 'boolean' || typeof value === 'number'
        ? value
        : String(value),
  };
};

const isEmptyPurchaseRequestResult = (value: unknown) =>
  Array.isArray(value) && value.length === 0;

const isSignedTransactionJws = (value: unknown): value is string =>
  typeof value === 'string' && value.split('.').length === 3;

const summarizePurchaseForDebug = (purchase: Partial<Purchase> | null | undefined) => {
  if (!purchase) {
    return null;
  }

  return {
    productId: purchase.productId,
    transactionDate: purchase.transactionDate,
    transactionId:
      typeof purchase.transactionId === 'string'
        ? `${purchase.transactionId.slice(0, 6)}...`
        : undefined,
    environment: getRawApplePurchaseEnvironment(purchase as Purchase),
    hasPurchaseToken: isSignedTransactionJws(purchase.purchaseToken),
    expirationDateIOS:
      'expirationDateIOS' in purchase ? purchase.expirationDateIOS : undefined,
  };
};

const getPurchaseErrorDebugDetails = (err: unknown) => {
  if (!err || typeof err !== 'object') {
    return {
      message: err == null ? undefined : String(err),
    };
  }

  const purchaseError = err as Partial<PurchaseError> & {
    responseCode?: unknown;
    debugMessage?: unknown;
  };
  return {
    code: purchaseError.code,
    message: purchaseError.message,
    responseCode: purchaseError.responseCode,
    debugMessage: purchaseError.debugMessage,
    productId: purchaseError.productId,
  };
};

const getPurchaseTimestampMs = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      return numeric;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return 0;
};

export const getApplePurchaseExpirationMs = (
  purchase: Partial<Purchase> | null | undefined
) =>
  getPurchaseTimestampMs(
    purchase && 'expirationDateIOS' in purchase
      ? purchase.expirationDateIOS
      : undefined
  );

export const sortApplePurchaseReplayCandidates = <TPurchase extends Partial<Purchase>>(
  purchases: readonly TPurchase[],
  nowMs = Date.now()
) =>
  [...purchases].sort((left, right) => {
    const leftExpiration = getApplePurchaseExpirationMs(left);
    const rightExpiration = getApplePurchaseExpirationMs(right);
    const leftActive = leftExpiration > nowMs ? 1 : 0;
    const rightActive = rightExpiration > nowMs ? 1 : 0;

    if (leftActive !== rightActive) {
      return rightActive - leftActive;
    }

    if (leftExpiration !== rightExpiration) {
      return rightExpiration - leftExpiration;
    }

    return (
      getPurchaseTimestampMs(right.transactionDate) -
      getPurchaseTimestampMs(left.transactionDate)
    );
  });

const formatDebugIdentifier = (value?: string | null) => {
  const normalized = value?.trim();
  if (!normalized) {
    return null;
  }

  if (normalized.length <= 12) {
    return `${normalized} (len:${normalized.length})`;
  }

  return `${normalized.slice(0, 6)}...${normalized.slice(-6)} (len:${normalized.length})`;
};

const summarizeEntitlementPayload = (entitlement?: ServerEntitlementPayload) => {
  const appleContext = resolveAppleIapContext(entitlement);
  return {
    provider: entitlement?.provider,
    status: entitlement?.status,
    lifecycleStatus:
      entitlement?.lifecycle_status ?? entitlement?.lifecycleStatus,
    tier: entitlement?.tier,
    uiState: entitlement?.ui_state ?? entitlement?.uiState,
    hasSubscription:
      entitlement?.has_subscription ?? entitlement?.hasSubscription,
    access: entitlement?.access,
    subscriptionRef: formatDebugIdentifier(
      entitlement?.subscription_id ?? entitlement?.subscriptionId
    ),
    productId: entitlement?.product_id ?? entitlement?.productId,
    currentPeriodEnd:
      entitlement?.current_period_end ?? entitlement?.currentPeriodEnd,
    expiresAt: entitlement?.expires_at ?? entitlement?.expiresAt,
    updatedAt: entitlement?.updated_at ?? entitlement?.updatedAt,
    appleEnvironmentMismatch: entitlement?.apple_environment_mismatch,
    requestedAppleEnvironment: entitlement?.requested_apple_environment,
    storedAppleEnvironment: entitlement?.stored_apple_environment,
    hasAppleContext: Boolean(appleContext),
    appleProductIds: appleContext?.productIds,
    hasAppleAppAccountToken: Boolean(appleContext?.appAccountToken),
    keys:
      entitlement && typeof entitlement === 'object'
        ? Object.keys(entitlement).sort()
        : [],
  };
};

const decodeJwsSegment = (segment?: string): Record<string, unknown> | null => {
  if (!segment) {
    return null;
  }

  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      '='
    );
    return JSON.parse(globalThis.atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const summarizeSignedTransactionJws = (signedTransaction?: string | null) => {
  const parts = signedTransaction?.split('.') ?? [];
  const header = decodeJwsSegment(parts[0]);
  const payload = decodeJwsSegment(parts[1]);
  const x5c = Array.isArray(header?.x5c) ? header.x5c : [];

  return {
    jwsPartCount: parts.length,
    headerAlg: typeof header?.alg === 'string' ? header.alg : undefined,
    x5cCount: x5c.length,
    x5cLengths: x5c.map((item) =>
      typeof item === 'string' ? item.length : null
    ),
    x5cFirstPrefix:
      typeof x5c[0] === 'string' ? `${x5c[0].slice(0, 12)}...` : undefined,
    payloadEnvironment:
      typeof payload?.environment === 'string' ? payload.environment : undefined,
    payloadBundleId:
      typeof payload?.bundleId === 'string' ? payload.bundleId : undefined,
    payloadProductId:
      typeof payload?.productId === 'string' ? payload.productId : undefined,
    hasPayloadTransactionId: typeof payload?.transactionId === 'string',
    payloadSignedDate:
      typeof payload?.signedDate === 'number' ? payload.signedDate : undefined,
    payloadExpiresDate:
      typeof payload?.expiresDate === 'number' ? payload.expiresDate : undefined,
  };
};

const shouldLiveRefreshStripeEntitlement = (
  entitlement?: ServerEntitlementPayload,
  options: FetchSubscriptionStatusOptions = {}
) => {
  if (options.live === true) {
    return false;
  }

  const provider = String(entitlement?.provider ?? '').trim().toLowerCase();
  if (provider !== 'stripe') {
    return false;
  }

  const hasSubscription =
    entitlement?.has_subscription ??
    entitlement?.hasSubscription ??
    entitlement?.access;
  return hasSubscription !== true;
};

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
  const forceSandboxApplePurchaseFlow = isAppleIapSandboxForcePurchaseFlowEnabled();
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
  const [, setAppAccountToken] = useState<string | null>(null);
  const [approvedProductIds, setApprovedProductIds] = useState<readonly string[]>([]);
  const [productCatalog, setProductCatalog] = useState<readonly SubscriptionProduct[]>([]);
  const [hasResolvedAppleProductIds, setHasResolvedAppleProductIds] = useState(false);
  const [storeKitReady, setStoreKitReady] = useState(false);
  const [purchaseListenersReady, setPurchaseListenersReady] = useState(false);
  const [, setPurchasePhase] = useState<PurchasePhase>('idle');
  const [, setStoreKitConnectionState] = useState<StoreKitConnectionState>('idle');
  const [appleIapDebugState, setAppleIapDebugState] =
    useState<AppleIapDebugState | null>(null);
  const purchaseProcessingRef = useRef(false);
  const lastPurchaseErrorRef = useRef<PurchaseError | null>(null);
  const lastServerUpdateRef = useRef<number | null>(null);
  const appAccountTokenRef = useRef<string | null>(null);
  const activeAppleIapDebugSessionRef = useRef<string | null>(null);
  const startupAppleIapDebugSessionRef = useRef<string | null>(null);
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
  const traceAppleIapDebug = useCallback(
    (
      sessionId: string,
      step: string,
      details?: Record<string, unknown> | null,
      level: AppleIapDebugLevel = 'info'
    ) => {
      setAppleIapDebugState((current) => ({
        sessionId,
        step,
        level,
        entries: current?.entries,
      }));
      void recordAppleIapDebugEvent(sessionId, step, details, level).then(
        (entry) => {
          setAppleIapDebugState((current) => ({
            sessionId: entry.sessionId,
            step: entry.step,
            level: entry.level,
            entries: [...(current?.entries ?? []), entry].slice(-30),
          }));
        }
      );
    },
    []
  );
  useEffect(() => {
    if (!APPLE_IAP_DEBUG_PANEL_ENABLED) {
      return;
    }

    let isMounted = true;
    void readAppleIapDebugEvents().then((entries) => {
      if (!isMounted || !entries.length) {
        return;
      }
      const latest = entries[entries.length - 1];
      setAppleIapDebugState((current) => ({
        sessionId: current?.sessionId ?? latest.sessionId,
        step: current?.step ?? latest.step,
        level: current?.level ?? latest.level,
        entries,
      }));
    });

    return () => {
      isMounted = false;
    };
  }, []);
  const getStartupAppleIapDebugSession = useCallback(() => {
    if (!startupAppleIapDebugSessionRef.current) {
      startupAppleIapDebugSessionRef.current =
        createAppleIapDebugSession('iap-startup');
    }
    return startupAppleIapDebugSessionRef.current;
  }, []);
  const beginPurchaseAppleIapDebugSession = useCallback(
    (
      step: string,
      details?: Record<string, unknown> | null,
      level: AppleIapDebugLevel = 'info'
    ) => {
      const sessionId = createAppleIapDebugSession('iap-purchase');
      activeAppleIapDebugSessionRef.current = sessionId;
      traceAppleIapDebug(sessionId, step, details, level);
      return sessionId;
    },
    [traceAppleIapDebug]
  );
  const getActiveAppleIapDebugSession = useCallback(
    (step: string, details?: Record<string, unknown> | null) =>
      activeAppleIapDebugSessionRef.current ??
      beginPurchaseAppleIapDebugSession(step, details),
    [beginPurchaseAppleIapDebugSession]
  );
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
        const debugSessionId = getActiveAppleIapDebugSession(
          'purchase.listener.error',
          getPurchaseErrorDebugDetails(err)
        );
        if (isUserCancelledError(err)) {
          traceAppleIapDebug(
            debugSessionId,
            'purchase.listener.cancelled',
            getPurchaseErrorDebugDetails(err),
            'warning'
          );
          settlePendingPurchaseRef.current('cancelled');
          return;
        }
        traceAppleIapDebug(
          debugSessionId,
          'purchase.listener.error',
          getPurchaseErrorDebugDetails(err),
          'error'
        );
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
      traceAppleIapDebug(
        getStartupAppleIapDebugSession(),
        'storekit.listeners.attached'
      );
      setError((currentError) =>
        currentError === APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE ? null : currentError
      );
      return true;
    } catch (err) {
      resetPurchaseListenerState();
      traceAppleIapDebug(
        getStartupAppleIapDebugSession(),
        'storekit.listeners.attach_failed',
        { error: err instanceof Error ? err.message : String(err) },
        'error'
      );
      if (!hasStripeEntitlementRef.current) {
        setError(APPLE_PURCHASE_LISTENERS_NOT_READY_MESSAGE);
      }
      return false;
    }
  }, [
    getActiveAppleIapDebugSession,
    getStartupAppleIapDebugSession,
    resetPurchaseListenerState,
    traceAppleIapDebug,
  ]);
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
      {
        ...options,
        appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
      }
    );

    if (shouldLiveRefreshStripeEntitlement(entitlement, options)) {
      return fetchSubscriptionStatus(
        userId,
        walletAddress,
        signMessage,
        { ...options, appleEnvironment: DEFAULT_APPLE_ENVIRONMENT, live: true }
      );
    }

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
      } catch {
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
          const debugSessionId = getActiveAppleIapDebugSession(
            'purchase.request.timeout'
          );
          traceAppleIapDebug(
            debugSessionId,
            'purchase.request.timeout',
            {
              timeoutMs: APPLE_PURCHASE_UPDATE_TIMEOUT_MS,
              phase: pendingPurchaseRef.current.phase,
              lastPurchaseError: getPurchaseErrorDebugDetails(
                lastPurchaseErrorRef.current
              ),
            },
            'error'
          );
          pendingPurchaseRef.current = null;
          setPurchasePhase('idle');
          setError((prev) => prev ?? APPLE_PURCHASE_UPDATE_MISSING_MESSAGE);
          resolve('error');
        }
      }, APPLE_PURCHASE_UPDATE_TIMEOUT_MS);

      pendingPurchaseRef.current = {
        resolve,
        timeoutId,
        phase: 'waiting_for_storekit',
      };
    });
  }, [getActiveAppleIapDebugSession, settlePendingPurchase, traceAppleIapDebug]);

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
    const debugSessionId = getStartupAppleIapDebugSession();
    if (!shouldEnable || !userId) {
      traceAppleIapDebug(
        debugSessionId,
        'subscription.refresh.skipped',
        { shouldEnable, hasUserId: Boolean(userId) },
        'warning'
      );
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
    const apiTarget = resolveSubscriptionApiTarget();
    traceAppleIapDebug(debugSessionId, 'subscription.refresh.start', {
      live: options.live === true,
      appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
      apiTarget: apiTarget.target,
      userRef: formatDebugIdentifier(userId),
      accountRef: formatDebugIdentifier(walletAddress),
      hasWalletAddress: Boolean(walletAddress),
      hasSignMessage: Boolean(signMessage),
    });
    try {
      const entitlement = await fetchBestServerEntitlement(options);
      applyEntitlementResponse(entitlement);
      traceAppleIapDebug(debugSessionId, 'subscription.refresh.ok', {
        ...summarizeEntitlementPayload(entitlement),
        normalizedHasSubscription:
          mapEntitlementToSubscriptionStatus(entitlement).hasSubscription,
      });
      setError(null);
    } catch (err: any) {
      const { message: appleBillingErrorMessage, parsedError } =
        resolveAppleBillingApiError(err);
      applyFallbackAppleProductIds();
      traceAppleIapDebug(
        debugSessionId,
        'subscription.refresh.error',
        {
          message: appleBillingErrorMessage ?? err?.message,
          code: parsedError?.code,
          retryable: parsedError?.retryable,
          verificationStatus: parsedError?.verificationStatus,
          status: err?.status,
        },
        'error'
      );
      setError(
        appleBillingErrorMessage ?? err?.message ?? 'Unable to load subscription status'
      );
    } finally {
      setChecking(false);
    }
  }, [
    shouldEnable,
    userId,
    walletAddress,
    signMessage,
    fetchBestServerEntitlement,
    applyEntitlementResponse,
    applyFallbackAppleProductIds,
    getStartupAppleIapDebugSession,
    traceAppleIapDebug,
  ]);

  const openStripePortal = useCallback(async () => {
    if (!userId || !walletAddress || !signMessage) {
      throw new Error('Stripe subscription management requires wallet connection');
    }

    const portalUrl = await createStripePortalSession({
      userId,
      walletAddress,
      signMessage,
      returnUrl: STRIPE_PORTAL_RETURN_URL,
    });

    await WebBrowser.openBrowserAsync(portalUrl, {
      dismissButtonStyle: 'close',
    });
    await refresh({ live: true });
  }, [refresh, signMessage, userId, walletAddress]);

  const normalizedProvider = (subscription?.provider ?? '').toLowerCase();
  const hasStripeEntitlement = normalizedProvider === 'stripe';
  const shouldUseStripeManagement =
    hasStripeEntitlement && !forceSandboxApplePurchaseFlow;
  // The server keeps answering provider "stripe" after a Stripe plan ended. Only a running one may
  // stand in for an Apple purchase: anything else Apple charged for must reach the server.
  const hasRunningStripePlan = shouldUseStripeManagement && subscription?.hasSubscription === true;

  useEffect(() => {
    hasStripeEntitlementRef.current = shouldUseStripeManagement;
  }, [shouldUseStripeManagement]);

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
      const debugSessionId = getStartupAppleIapDebugSession();
      if (connectionStateRef.current === 'connected' || connectionStateRef.current === 'connecting') {
        traceAppleIapDebug(debugSessionId, 'storekit.connect.skipped', {
          connectionState: connectionStateRef.current,
        });
        return;
      }

      const maxAttempts = 2;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          setConnectionState('connecting');
          traceAppleIapDebug(debugSessionId, 'storekit.connect.start', {
            attempt: attempt + 1,
            maxAttempts,
          });
          await initConnection();

          if (cancelled) {
            setConnectionState('ended');
            await endConnection().catch(() => {});
            return;
          }

          setConnectionState('connected');
          attachPurchaseListeners();
          setStoreKitReady(true);
          traceAppleIapDebug(debugSessionId, 'storekit.connect.ok', {
            attempt: attempt + 1,
            purchaseListenersReady: listenerStateRef.current.attached,
          });
          setError((currentError) =>
            currentError === 'Failed to connect to App Store' ? null : currentError
          );
          return;
        } catch (err) {
          setConnectionState('idle');
          setStoreKitReady(false);
          traceAppleIapDebug(
            debugSessionId,
            'storekit.connect.error',
            {
              attempt: attempt + 1,
              message: err instanceof Error ? err.message : String(err),
            },
            'error'
          );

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
    getStartupAppleIapDebugSession,
    resetPurchaseListenerState,
    setConnectionState,
    traceAppleIapDebug,
  ]);

  useEffect(() => {
    if (!canUseApplePurchaseFlow || !storeKitReady) {
      return;
    }

    if (!hasResolvedAppleProductIds) {
      return;
    }

    const loadProducts = async () => {
      const debugSessionId = getStartupAppleIapDebugSession();
      if (appleBillingBackendError) {
        setProductCatalog([]);
        traceAppleIapDebug(
          debugSessionId,
          'products.load.blocked_backend',
          { message: appleBillingBackendError },
          'error'
        );
        if (!hasStripeEntitlementRef.current) {
          setError(appleBillingBackendError);
        }
        return;
      }

      if (approvedProductIds.length === 0) {
        setProductCatalog([]);
        traceAppleIapDebug(
          debugSessionId,
          'products.load.no_approved_ids',
          null,
          'warning'
        );
        if (!hasStripeEntitlementRef.current) {
          setError(APPLE_PRODUCTS_UNAVAILABLE_MESSAGE);
        }
        return;
      }

      try {
        traceAppleIapDebug(debugSessionId, 'products.load.start', {
          approvedProductIds,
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
        traceAppleIapDebug(debugSessionId, 'products.load.ok', {
          storeProductCount: storeProducts?.length ?? 0,
          approvedStoreProductCount: appleProducts.length,
          catalogCount: nextProductCatalog.length,
          productIds: nextProductCatalog.map((product) => product.productId),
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
        traceAppleIapDebug(
          debugSessionId,
          'products.load.error',
          { message: err instanceof Error ? err.message : String(err) },
          'error'
        );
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
    getStartupAppleIapDebugSession,
    hasResolvedAppleProductIds,
    storeKitReady,
    traceAppleIapDebug,
  ]);

  const handlePurchaseVerification = useCallback(
    async (purchase: Purchase) => {
      const debugSessionId = getActiveAppleIapDebugSession(
        'purchase.verify.received',
        {
          productId: purchase.productId,
          transactionDate: purchase.transactionDate,
          environment: getRawApplePurchaseEnvironment(purchase),
        }
      );
      traceAppleIapDebug(debugSessionId, 'purchase.verify.received', {
        productId: purchase.productId,
        transactionDate: purchase.transactionDate,
        environment: getRawApplePurchaseEnvironment(purchase),
      });

      if (!shouldEnable || !userId || !walletAddress || !signMessage) {
        traceAppleIapDebug(
          debugSessionId,
          'purchase.verify.skipped_missing_auth',
          {
            shouldEnable,
            hasUserId: Boolean(userId),
            hasWalletAddress: Boolean(walletAddress),
            hasSignMessage: Boolean(signMessage),
          },
          'error'
        );
        return;
      }

      if (purchaseProcessingRef.current) {
        traceAppleIapDebug(
          debugSessionId,
          'purchase.verify.skipped_in_flight',
          null,
          'warning'
        );
        return;
      }

      beginPendingPurchaseVerification();

      if (hasRunningStripePlan) {
        traceAppleIapDebug(
          debugSessionId,
          'purchase.verify.skipped_stripe_entitlement',
          null,
          'warning'
        );
        settlePendingPurchase('success');
        try {
          await finishTransaction({ purchase, isConsumable: false });
        } catch {}
        return;
      }

      if (appleBillingConfigError) {
        traceAppleIapDebug(
          debugSessionId,
          'purchase.verify.blocked_config',
          { message: appleBillingConfigError },
          'error'
        );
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
        traceAppleIapDebug(debugSessionId, 'purchase.verify.prepare_jws', {
          productId: purchase.productId,
          verificationEnvironment,
          hasAppAccountToken: Boolean(token),
          purchase: summarizePurchaseForDebug(purchase),
        });

        const storeKitSku = purchase.productId;

        if (!storeKitSku) {
          throw new Error(
            'Purchase payload missing product identifier. Please try again.'
          );
        }

        let signedTransaction: string | null | undefined;
        let signedTransactionSource = 'none';

        if (isSignedTransactionJws(purchase.purchaseToken)) {
          signedTransaction = purchase.purchaseToken;
          signedTransactionSource = 'purchase_token';
        }

        if (!signedTransaction) {
          try {
            const currentEntitlement = await currentEntitlementIOS(storeKitSku);
            traceAppleIapDebug(
              debugSessionId,
              'purchase.verify.current_entitlement',
              {
                productId: storeKitSku,
                purchase: summarizePurchaseForDebug(currentEntitlement),
              }
            );
            if (isSignedTransactionJws(currentEntitlement?.purchaseToken)) {
              signedTransaction = currentEntitlement.purchaseToken;
              signedTransactionSource = 'current_entitlement';
            }
          } catch (currentEntitlementError: any) {
            traceAppleIapDebug(
              debugSessionId,
              'purchase.verify.current_entitlement_error',
              getPurchaseErrorDebugDetails(currentEntitlementError),
              'warning'
            );
          }
        }

        if (!signedTransaction) {
          try {
            const latestTransaction = await latestTransactionIOS(storeKitSku);
            traceAppleIapDebug(
              debugSessionId,
              'purchase.verify.latest_transaction',
              {
                productId: storeKitSku,
                purchase: summarizePurchaseForDebug(latestTransaction),
              }
            );
            if (isSignedTransactionJws(latestTransaction?.purchaseToken)) {
              signedTransaction = latestTransaction.purchaseToken;
              signedTransactionSource = 'latest_transaction';
            }
          } catch (latestTransactionError: any) {
            traceAppleIapDebug(
              debugSessionId,
              'purchase.verify.latest_transaction_error',
              getPurchaseErrorDebugDetails(latestTransactionError),
              'warning'
            );
          }
        }

        if (!signedTransaction) {
          signedTransaction = await getTransactionJwsIOS(storeKitSku);
          signedTransactionSource = 'product_latest_jws';
        }

        traceAppleIapDebug(debugSessionId, 'purchase.verify.jws_loaded', {
          productId: storeKitSku,
          source: signedTransactionSource,
          hasSignedTransaction: Boolean(signedTransaction),
          ...summarizeSignedTransactionJws(signedTransaction),
        });

        if (!signedTransaction || signedTransaction.split('.').length !== 3) {
          throw new Error(
            'Unable to load signed transaction for purchase. Please try again.'
          );
        }

        traceAppleIapDebug(debugSessionId, 'purchase.verify.request.start', {
          productId: purchase.productId,
          verificationEnvironment,
        });
        const entitlement = await verifyApplePurchase({
          userId,
          walletAddress,
          signMessage,
          environment: verificationEnvironment,
          signedTransaction,
          productId: purchase.productId,
          appAccountToken: token,
          debugSessionId,
          debugStep: 'purchase.verify.request',
        });
        traceAppleIapDebug(debugSessionId, 'purchase.verify.request.ok', {
          provider: entitlement.provider,
          status: entitlement.status,
          tier: entitlement.tier,
          hasSubscription:
            entitlement.has_subscription ?? entitlement.hasSubscription,
        });

        const verificationOutcome = await confirmPaidServerEntitlement(entitlement);
        await finishTransaction({ purchase, isConsumable: false });

        if (verificationOutcome === 'confirmed_paid') {
          traceAppleIapDebug(debugSessionId, 'purchase.verify.confirmed_paid');
          setError(null);
          settlePendingPurchase('success');
          return;
        }

        traceAppleIapDebug(
          debugSessionId,
          'purchase.verify.sync_pending',
          null,
          'warning'
        );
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

            traceAppleIapDebug(
              debugSessionId,
              'purchase.verify.app_account_token_mismatch',
              null,
              'error'
            );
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
              traceAppleIapDebug(debugSessionId, 'purchase.verify.conflict_refresh_paid');
              setError(null);
              settlePendingPurchase('success');
            } else {
              traceAppleIapDebug(
                debugSessionId,
                'purchase.verify.conflict_refresh_unpaid',
                {
                  provider: latestStatus.provider,
                  status: latestStatus.status,
                  tier: latestStatus.tier,
                },
                'error'
              );
              setError(
                'Subscription status changed while this purchase was processing. Please review the latest billing options.'
              );
              settlePendingPurchase('error');
            }
          } catch (refreshError: any) {
            traceAppleIapDebug(
              debugSessionId,
              'purchase.verify.conflict_refresh_error',
              { message: refreshError?.message },
              'error'
            );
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
            traceAppleIapDebug(
              debugSessionId,
              'purchase.verify.retryable_error',
              {
                message: appleBillingErrorMessage ?? err?.message,
                code: parsedError.code,
                verificationStatus: parsedError.verificationStatus,
                environment: parsedError.environment,
                requestedEnvironment: parsedError.requestedEnvironment,
                detectedEnvironment: parsedError.detectedEnvironment,
                attemptedEnvironments: parsedError.attemptedEnvironments,
                retriedEnvironment: parsedError.retriedEnvironment,
                status: err.status,
              },
              'error'
            );
            setError(
              appleBillingErrorMessage ??
                'Apple server verification is temporarily unavailable. Please try again shortly.'
            );
            settlePendingPurchase('error');
            return;
          }
        }
        traceAppleIapDebug(
          debugSessionId,
          'purchase.verify.error',
          {
            message: appleBillingErrorMessage ?? err?.message,
            code: parsedError?.code,
            verificationStatus: parsedError?.verificationStatus,
            environment: parsedError?.environment,
            requestedEnvironment: parsedError?.requestedEnvironment,
            detectedEnvironment: parsedError?.detectedEnvironment,
            attemptedEnvironments: parsedError?.attemptedEnvironments,
            retriedEnvironment: parsedError?.retriedEnvironment,
            status: err?.status,
          },
          'error'
        );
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
      hasRunningStripePlan,
      confirmPaidServerEntitlement,
      beginPendingPurchaseVerification,
      getActiveAppleIapDebugSession,
      applyEntitlementResponse,
      fetchBestServerEntitlement,
      persistResolvedAppAccountToken,
      refresh,
      traceAppleIapDebug,
    ]
  );

  useEffect(() => {
    handlePurchaseVerificationRef.current = handlePurchaseVerification;
  }, [handlePurchaseVerification]);

  const replayAvailablePurchases = useCallback(async () => {
    const debugSessionId = getActiveAppleIapDebugSession(
      'restore.replay.start'
    );
    const approvedProductIdSet = new Set(approvedProductIds);

    const currentEntitlements: Purchase[] = [];
    for (const productId of approvedProductIds) {
      try {
        const currentEntitlement = await currentEntitlementIOS(productId);
        traceAppleIapDebug(debugSessionId, 'restore.replay.current_entitlement', {
          productId,
          purchase: summarizePurchaseForDebug(currentEntitlement),
        });
        if (
          currentEntitlement &&
          approvedProductIdSet.has(currentEntitlement.productId)
        ) {
          currentEntitlements.push(currentEntitlement as Purchase);
        }
      } catch (currentEntitlementError: any) {
        traceAppleIapDebug(
          debugSessionId,
          'restore.replay.current_entitlement_error',
          {
            productId,
            ...getPurchaseErrorDebugDetails(currentEntitlementError),
          },
          'warning'
        );
      }
    }

    if (currentEntitlements.length) {
      const entitlementsToReplay =
        sortApplePurchaseReplayCandidates(currentEntitlements);
      traceAppleIapDebug(debugSessionId, 'restore.replay.selected_entitlement', {
        purchase: summarizePurchaseForDebug(entitlementsToReplay[0]),
        candidates: entitlementsToReplay.slice(0, 4).map(summarizePurchaseForDebug),
      });
      await handlePurchaseVerification(entitlementsToReplay[0] as Purchase);
      return true;
    }

    const findMatchingPurchases = async (
      options?: Parameters<typeof getAvailablePurchases>[0]
    ) => {
      const purchases = await getAvailablePurchases(options);
      const matching = purchases.filter((purchase) =>
        approvedProductIdSet.has(purchase.productId)
      );
      traceAppleIapDebug(debugSessionId, 'restore.replay.available_purchases', {
        purchaseCount: purchases.length,
        matchingCount: matching.length,
        approvedProductIds,
        onlyActive: Boolean(options?.onlyIncludeActiveItemsIOS),
        purchases: matching.slice(0, 3).map(summarizePurchaseForDebug),
      });
      return matching;
    };

    let matching = await findMatchingPurchases({
      onlyIncludeActiveItemsIOS: true,
    });

    if (!matching.length) {
      matching = await findMatchingPurchases();
    }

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

    const purchasesToReplay = sortApplePurchaseReplayCandidates(matching);
    traceAppleIapDebug(debugSessionId, 'restore.replay.selected_purchase', {
      purchase: summarizePurchaseForDebug(purchasesToReplay[0]),
      candidates: purchasesToReplay.slice(0, 4).map(summarizePurchaseForDebug),
    });

    await handlePurchaseVerification(purchasesToReplay[0] as Purchase);

    return true;
  }, [
    approvedProductIds,
    getActiveAppleIapDebugSession,
    handlePurchaseVerification,
    subscription,
    traceAppleIapDebug,
  ]);

  const recoverAlreadyOwnedPurchase = useCallback(
    async (
      existingPurchaseResultPromise?: Promise<PurchaseResult>
    ): Promise<PurchaseResult> => {
      const debugSessionId = getActiveAppleIapDebugSession(
        'already_owned.recovery.start'
      );
      traceAppleIapDebug(debugSessionId, 'already_owned.recovery.start');
      setError(APPLE_RESTORE_EXISTING_PURCHASE_MESSAGE);

      const replayResultPromise = pendingPurchaseRef.current
        ? existingPurchaseResultPromise ?? waitForPurchaseResult()
        : waitForPurchaseResult();

      try {
        const replayedPurchase = await replayAvailablePurchases();
        traceAppleIapDebug(debugSessionId, 'already_owned.recovery.replayed', {
          replayedPurchase,
        });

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
          traceAppleIapDebug(debugSessionId, 'already_owned.recovery.ok', {
            provider: latestStatus.provider,
            status: latestStatus.status,
            tier: latestStatus.tier,
          });
          setError(null);
          return 'success';
        }

        traceAppleIapDebug(
          debugSessionId,
          'already_owned.recovery.no_paid_entitlement',
          {
            provider: latestStatus.provider,
            status: latestStatus.status,
            tier: latestStatus.tier,
            replayedPurchase,
          },
          'error'
        );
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
        traceAppleIapDebug(
          debugSessionId,
          'already_owned.recovery.error',
          { message: appleBillingErrorMessage ?? restoreError?.message },
          'error'
        );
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
      getActiveAppleIapDebugSession,
      replayAvailablePurchases,
      settlePendingPurchase,
      traceAppleIapDebug,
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

      const localSubscriptionMessage =
        subscription?.hasSubscription && !forceSandboxApplePurchaseFlow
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

        if (latestStatus.hasSubscription && !forceSandboxApplePurchaseFlow) {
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
        beginPurchaseAppleIapDebugSession(
          'purchase.request.missing_context',
          {
            tier,
            productId,
            storeKitReady,
            purchaseListenersReady,
          },
          'error'
        );
        setError(APPLE_CONTEXT_LOADING_MESSAGE);
        return 'error';
      }

      setLoading(true);
      setError(null);
      lastPurchaseErrorRef.current = null;
      const debugSessionId = beginPurchaseAppleIapDebugSession(
        'purchase.request.start',
        {
          tier,
          productId,
          hasAppAccountToken: Boolean(token),
          storeKitReady,
          purchaseListenersReady,
          productCatalogCount: productCatalog.length,
        }
      );
      const purchaseResultPromise = waitForPurchaseResult();

      try {
        const requestResult = await requestPurchase({
          type: 'subs',
          request: {
            apple: {
              sku: productId,
              appAccountToken: token,
              andDangerouslyFinishTransactionAutomatically: false,
            },
          },
        });
        traceAppleIapDebug(debugSessionId, 'purchase.request.dispatched', {
          productId,
          requestResult: summarizePurchaseValue(requestResult),
        });

        if (isEmptyPurchaseRequestResult(requestResult)) {
          traceAppleIapDebug(
            debugSessionId,
            'purchase.request.empty_result_recovery.start',
            { productId },
            'warning'
          );
          return await recoverAlreadyOwnedPurchase(purchaseResultPromise);
        }

        const outcome = await purchaseResultPromise;
        traceAppleIapDebug(
          debugSessionId,
          'purchase.request.outcome',
          {
            outcome,
            lastPurchaseError: getPurchaseErrorDebugDetails(
              lastPurchaseErrorRef.current
            ),
          },
          outcome === 'success' ? 'info' : 'warning'
        );
        if (
          outcome === 'error' &&
          isAppleAlreadyOwnedPurchaseError(lastPurchaseErrorRef.current)
        ) {
          return await recoverAlreadyOwnedPurchase();
        }
        return outcome;
      } catch (err: any) {
        if (err?.code === 'E_USER_CANCELLED') {
          traceAppleIapDebug(
            debugSessionId,
            'purchase.request.cancelled',
            getPurchaseErrorDebugDetails(err),
            'warning'
          );
          settlePendingPurchase('cancelled');
          await purchaseResultPromise;
          return 'cancelled';
        }
        if (isAppleAlreadyOwnedPurchaseError(err)) {
          traceAppleIapDebug(
            debugSessionId,
            'purchase.request.already_owned',
            getPurchaseErrorDebugDetails(err),
            'warning'
          );
          return await recoverAlreadyOwnedPurchase(purchaseResultPromise);
        }
        settlePendingPurchase('error');
        traceAppleIapDebug(
          debugSessionId,
          'purchase.request.error',
          getPurchaseErrorDebugDetails(err),
          'error'
        );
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
      forceSandboxApplePurchaseFlow,
      hasResolvedAppleProductIds,
      purchaseListenersReady,
      productCatalog,
      beginPurchaseAppleIapDebugSession,
      recoverAlreadyOwnedPurchase,
      settlePendingPurchase,
      storeKitReady,
      refresh,
      subscription,
      traceAppleIapDebug,
      waitForPurchaseResult,
    ]
  );

  const manageSubscription = useCallback(async () => {
    if (!shouldEnable) {
      throw new Error('Apple subscriptions not available');
    }

    // If the backend reports a Stripe subscription (e.g. existing web subscriber),
    // route management through the Stripe customer portal instead of Apple's UI.
    if (shouldUseStripeManagement) {
      await openStripePortal();
      return;
    }

    try {
      nextForegroundRefreshShouldUseLiveRef.current = true;
      await deepLinkToSubscriptions();
    } catch {
      await Linking.openURL(fallbackManageUrl);
    }
  }, [shouldEnable, shouldUseStripeManagement, openStripePortal]);

  const restorePurchases = useCallback(async () => {
    if (!shouldEnable || !userId) {
      throw new Error('Apple subscriptions not available');
    }

    if (!APPLE_IAP_ENABLED) {
      throw new Error('Apple subscriptions are disabled in this build.');
    }

    if (hasRunningStripePlan) {
      return;
    }

    const debugSessionId = beginPurchaseAppleIapDebugSession('restore.start', {
      hasStripeEntitlement: shouldUseStripeManagement,
      storeKitReady,
      purchaseListenersReady,
    });

    if (appleBillingConfigError) {
      traceAppleIapDebug(
        debugSessionId,
        'restore.blocked_config',
        { message: appleBillingConfigError },
        'error'
      );
      setError(appleBillingConfigError);
      throw new Error(appleBillingConfigError);
    }

    setLoading(true);
    setError(null);

    try {
      await replayAvailablePurchases();
      await refresh({ live: true });
      traceAppleIapDebug(debugSessionId, 'restore.ok');
    } catch (err: any) {
      const { message: appleBillingErrorMessage } = resolveAppleBillingApiError(err);
      traceAppleIapDebug(
        debugSessionId,
        'restore.error',
        { message: appleBillingErrorMessage ?? err?.message },
        'error'
      );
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
    hasRunningStripePlan,
    shouldUseStripeManagement,
    replayAvailablePurchases,
    beginPurchaseAppleIapDebugSession,
    purchaseListenersReady,
    storeKitReady,
    traceAppleIapDebug,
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
      appleIapDebugLabel: formatAppleIapDebugLabel(appleIapDebugState),
      appleIapDebugState,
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
    appleIapDebugLabel: formatAppleIapDebugLabel(appleIapDebugState),
    appleIapDebugState,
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
