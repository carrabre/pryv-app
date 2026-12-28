import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildAuthMessage,
  buildWalletAuthHeaders,
  generateUuid,
} from '@/utils/api';
import {
  APP_ACCOUNT_TOKEN_PREFIX,
  AppleEnvironment,
  APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  DEFAULT_APPLE_ENVIRONMENT,
  SUBSCRIPTION_API_BASE,
  SUBSCRIPTION_PRODUCTS,
  type SubscriptionProduct,
  Tier,
} from './constants';

const SUBSCRIPTION_STATUS_PATH = '/subscription-status';
const APPLE_VERIFY_PATH = '/apple-iap/verify';
const STRIPE_PORTAL_PATH = '/api/mobile/create-portal-session';
export const SUBSCRIPTION_API_TIMEOUT_MS = 30000;
const SUBSCRIPTION_AUTH_SIGNATURE_TIMEOUT_MS = 45000;

const requireBaseUrl = () => {
  if (!SUBSCRIPTION_API_BASE) {
    throw new Error('EXPO_PUBLIC_TEE_ENCLAVE_URL must be set for subscription APIs');
  }
  return SUBSCRIPTION_API_BASE;
};

const buildUrl = (path: string) => {
  const base = requireBaseUrl();
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
};

const isAbortError = (error: unknown): error is Error =>
  error instanceof Error && error.name === 'AbortError';

export interface SubscriptionStatusResponse {
  has_subscription?: boolean;
  hasSubscription?: boolean;
  status?: string;
  access?: boolean;
  lifecycle_status?: string;
  lifecycleStatus?: string;
  will_renew?: boolean;
  willRenew?: boolean;
  subscription_id?: string;
  subscriptionId?: string;
  tier?: 'free' | Tier;
  product_id?: string;
  productId?: string;
  plan_id?: string;
  planId?: string;
  provider?: 'apple' | 'stripe' | string;
  updated_at?: number;
  updatedAt?: number;
  expires_at?: number;
  expiresAt?: number;
  started_at?: number;
  startedAt?: number;
  current_period_start?: number;
  currentPeriodStart?: number;
  current_period_end?: number;
  currentPeriodEnd?: number;
  renews_at?: number | null;
  renewsAt?: number | null;
  ended_at?: number | null;
  endedAt?: number | null;
  cancel_at_period_end?: boolean;
  cancelAtPeriodEnd?: boolean;
  cancel_at?: number | null;
  cancelAt?: number | null;
  canceled_at?: number | null;
  canceledAt?: number | null;
  cancel_requested_at?: number | null;
  cancelRequestedAt?: number | null;
  cancelled_at?: number | null;
  cancelledAt?: number | null;
  grace_period_ends_at?: number | null;
  gracePeriodEndsAt?: number | null;
  billing_retry_started_at?: number | null;
  billingRetryStartedAt?: number | null;
  hold_started_at?: number | null;
  holdStartedAt?: number | null;
  paused_from?: number | null;
  pausedFrom?: number | null;
  paused_until?: number | null;
  pausedUntil?: number | null;
  last_renewed_at?: number | null;
  lastRenewedAt?: number | null;
  last_changed_at?: number | null;
  lastChangedAt?: number | null;
  last_store_event_at?: number | null;
  lastStoreEventAt?: number | null;
  last_verified_at?: number | null;
  lastVerifiedAt?: number | null;
  has_pending_update?: boolean;
  hasPendingUpdate?: boolean;
  will_auto_renew?: boolean;
  willAutoRenew?: boolean;
  ui_state?: string;
  uiState?: string;
  change?: {
    type?: string | null;
    effective_now?: boolean;
    effectiveNow?: boolean;
    effective_at?: number | null;
    effectiveAt?: number | null;
    from_tier?: string | null;
    fromTier?: string | null;
    to_tier?: string | null;
    toTier?: string | null;
  } | null;
  pending_change?: {
    type?: string | null;
    effective_now?: boolean;
    effectiveNow?: boolean;
    effective_at?: number | null;
    effectiveAt?: number | null;
    from_tier?: string | null;
    fromTier?: string | null;
    to_tier?: string | null;
    toTier?: string | null;
  } | null;
  pendingChange?: {
    type?: string | null;
    effective_now?: boolean;
    effectiveNow?: boolean;
    effective_at?: number | null;
    effectiveAt?: number | null;
    from_tier?: string | null;
    fromTier?: string | null;
    to_tier?: string | null;
    toTier?: string | null;
  } | null;
  management?: {
    provider?: string | null;
    can_manage?: boolean;
    canManage?: boolean;
    label?: string | null;
  } | null;
  appleIapContext?: AppleIapContextResponse;
  apple_iap_context?: AppleIapContextResponse;
  previous_plan_id?: string | null;
  previous_tier?: 'free' | Tier | null;
  plan_change?: string | null;
  plan_changed_at?: number | null;
  [key: string]: unknown;
}

export interface FetchSubscriptionStatusOptions {
  appleEnvironment?: AppleEnvironment;
  live?: boolean;
}

export interface AppleIapContextResponse {
  appAccountToken?: string;
  app_account_token?: string;
  productIds?: string[];
  product_ids?: string[];
}

export interface ResolvedAppleIapContext {
  appAccountToken?: string;
  productIds: string[];
}

export interface AppleVerifyErrorResponse {
  error?: string;
  code?:
    | 'APPLE_LOCAL_TESTING_UNSUPPORTED'
    | 'APPLE_VERIFICATION_INVALID'
    | 'APPLE_VERIFICATION_RETRYABLE'
    | string;
  retryable?: boolean;
  verificationStatus?: string;
  verification_status?: string;
  environment?: AppleEnvironment | string;
  requestedEnvironment?: AppleEnvironment | string;
  requested_environment?: AppleEnvironment | string;
  detectedEnvironment?: AppleEnvironment | string;
  detected_environment?: AppleEnvironment | string;
  attemptedEnvironments?: string[];
  attempted_environments?: string[];
  retriedEnvironment?: AppleEnvironment | string;
  retried_environment?: AppleEnvironment | string;
  expectedAppAccountToken?: string;
  expected_app_account_token?: string;
}

export interface ParsedAppleVerifyError {
  error?: string;
  code?: AppleVerifyErrorResponse['code'];
  retryable: boolean;
  verificationStatus?: string;
  environment?: AppleEnvironment | string;
  requestedEnvironment?: AppleEnvironment | string;
  detectedEnvironment?: AppleEnvironment | string;
  attemptedEnvironments?: string[];
  retriedEnvironment?: AppleEnvironment | string;
  expectedAppAccountToken?: string;
}

export interface ResolvedAppleBillingApiError {
  message: string | null;
  parsedError: ParsedAppleVerifyError | null;
}

export class BillingApiError extends Error {
  status: number;
  body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = 'BillingApiError';
    this.status = status;
    this.body = body;
  }
}

async function fetchJsonWithTimeout<TPayload>({
  init,
  timeoutMessage,
  url,
}: {
  init?: RequestInit;
  timeoutMessage: string;
  url: string;
}): Promise<{ response: Response; payload: TPayload | null }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, SUBSCRIPTION_API_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as TPayload | null;
    return { response, payload };
  } catch (error) {
    if (isAbortError(error)) {
      throw new BillingApiError(timeoutMessage, 408, {
        code: 'REQUEST_TIMEOUT',
        error: timeoutMessage,
        timeoutMs: SUBSCRIPTION_API_TIMEOUT_MS,
      });
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

type StripePrice = {
  id: string;
  unit_amount_major: number;
  currency: string;
  display_amount: string;
  recurring: { interval: string; interval_count: number };
};

export async function fetchStripeCatalog(): Promise<SubscriptionProduct[]> {
  const { response, payload } = await fetchJsonWithTimeout<{
    prices: Partial<Record<Tier, StripePrice>>;
  }>({
    url: buildUrl('/stripe/price-details'),
    timeoutMessage: 'Stripe prices took too long to load.',
  });
  if (!response.ok) return [];

  return SUBSCRIPTION_PRODUCTS.flatMap((product) => {
    const price = payload?.prices?.[product.tier];
    if (
      !price ||
      typeof price.id !== 'string' || !price.id.startsWith('price_') ||
      typeof price.display_amount !== 'string' || !price.display_amount.trim() ||
      typeof price.currency !== 'string' || !price.currency ||
      !Number.isFinite(price.unit_amount_major) || price.unit_amount_major <= 0 ||
      price.recurring?.interval !== 'month' || price.recurring.interval_count !== 1
    ) return [];
    return [{
      ...product,
      productId: price.id,
      price: price.unit_amount_major,
      currency: price.currency.toUpperCase(),
      formattedPrice: `${price.display_amount} / month`,
    }];
  });
}

async function signSubscriptionAuthMessage(
  signMessage: (message: string) => Promise<string>,
  authMessage: string
) {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      signMessage(authMessage),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(
            new BillingApiError(
              'Approve the wallet signature prompt to check your subscription.',
              408,
              {
                code: 'SIGNATURE_TIMEOUT',
                error: 'Approve the wallet signature prompt to check your subscription.',
                timeoutMs: SUBSCRIPTION_AUTH_SIGNATURE_TIMEOUT_MS,
              }
            )
          );
        }, SUBSCRIPTION_AUTH_SIGNATURE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

export interface VerifyApplePurchaseRequest {
  userId: string;
  walletAddress: string;
  signMessage: (message: string) => Promise<string>;
  platform?: 'ios';
  environment?: AppleEnvironment;
  signedTransaction: string;
  productId: string;
  appAccountToken?: string;
  debugSessionId?: string;
  debugStep?: string;
}

export const getAppAccountTokenStorageKey = (userId: string) =>
  `${APP_ACCOUNT_TOKEN_PREFIX}${userId}`;

export async function getStoredAppAccountToken(
  userId: string
): Promise<string | null> {
  const key = getAppAccountTokenStorageKey(userId);
  const existing = await AsyncStorage.getItem(key);
  if (!existing || !existing.trim()) {
    return null;
  }
  return existing.trim();
}

export async function persistAppAccountToken(
  userId: string,
  token: string
): Promise<string> {
  const normalizedToken = token.trim();
  if (!normalizedToken) {
    throw new Error('appAccountToken is required');
  }

  const key = getAppAccountTokenStorageKey(userId);
  await AsyncStorage.setItem(key, normalizedToken);
  return normalizedToken;
}

export async function getOrCreateAppAccountToken(userId: string): Promise<string> {
  const existing = await getStoredAppAccountToken(userId);
  if (existing) {
    return existing;
  }
  const token = generateUuid();
  return persistAppAccountToken(userId, token);
}

const normalizeProductIds = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return [...new Set(
    value
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(Boolean)
  )];
};

const getOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const getOptionalStringArray = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const normalized = value
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter(Boolean);
  return normalized.length > 0 ? normalized : undefined;
};

export function resolveAppleIapContext(
  payload?: Pick<
    SubscriptionStatusResponse,
    'appleIapContext' | 'apple_iap_context'
  > | null
): ResolvedAppleIapContext | null {
  const rawContext = payload?.appleIapContext ?? payload?.apple_iap_context;
  if (!rawContext) {
    return null;
  }

  const appAccountTokenCandidate =
    rawContext.appAccountToken ?? rawContext.app_account_token;
  const appAccountToken =
    typeof appAccountTokenCandidate === 'string' && appAccountTokenCandidate.trim()
      ? appAccountTokenCandidate.trim()
      : undefined;
  const productIds = normalizeProductIds(
    rawContext.productIds ?? rawContext.product_ids
  );

  if (!appAccountToken && productIds.length === 0) {
    return null;
  }

  return {
    appAccountToken,
    productIds,
  };
}

export function parseAppleVerifyError(
  payload: unknown
): ParsedAppleVerifyError | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as AppleVerifyErrorResponse;
  const code = getOptionalString(record.code);
  const error = getOptionalString(record.error);
  const verificationStatus = getOptionalString(
    record.verificationStatus ?? record.verification_status
  );
  const environment = getOptionalString(record.environment);
  const requestedEnvironment = getOptionalString(
    record.requestedEnvironment ?? record.requested_environment
  );
  const detectedEnvironment = getOptionalString(
    record.detectedEnvironment ?? record.detected_environment
  );
  const attemptedEnvironments = getOptionalStringArray(
    record.attemptedEnvironments ?? record.attempted_environments
  );
  const retriedEnvironment = getOptionalString(
    record.retriedEnvironment ?? record.retried_environment
  );
  const expectedAppAccountToken = getOptionalString(
    record.expectedAppAccountToken ?? record.expected_app_account_token
  );
  const retryable =
    record.retryable === true ||
    code === 'APPLE_VERIFICATION_RETRYABLE' ||
    verificationStatus === 'retryable_verification_failure';

  if (
    !code &&
    !error &&
    !verificationStatus &&
    !environment &&
    !requestedEnvironment &&
    !detectedEnvironment &&
    !attemptedEnvironments &&
    !retriedEnvironment &&
    !expectedAppAccountToken
  ) {
    return null;
  }

  return {
    error,
    code,
    retryable,
    verificationStatus,
    environment,
    requestedEnvironment,
    detectedEnvironment,
    attemptedEnvironments,
    retriedEnvironment,
    expectedAppAccountToken,
  };
}

export function getAppleVerifyErrorMessage(
  parsedError?: ParsedAppleVerifyError | null
): string | null {
  if (!parsedError) {
    return null;
  }

  if (parsedError.code === 'APPLE_LOCAL_TESTING_UNSUPPORTED') {
    return 'This Apple purchase came from Xcode local StoreKit testing, which cannot sync against the current backend. Use a real Sandbox or TestFlight purchase to verify end-to-end billing.';
  }

  if (parsedError.code === 'APPLE_VERIFICATION_RETRYABLE' || parsedError.retryable) {
    return APPLE_PURCHASE_SYNC_PENDING_MESSAGE;
  }

  if (
    parsedError.code === 'APPLE_VERIFICATION_INVALID' &&
    parsedError.verificationStatus === 'invalid_certificate' &&
    parsedError.requestedEnvironment &&
    parsedError.detectedEnvironment &&
    parsedError.requestedEnvironment !== parsedError.detectedEnvironment
  ) {
    return `Apple purchase verification used the ${parsedError.requestedEnvironment} environment, but the transaction looks like ${parsedError.detectedEnvironment}. Update the Apple IAP environment for this build, then refresh again.`;
  }

  return parsedError.error ?? null;
}

export function resolveAppleBillingApiError(
  error: unknown
): ResolvedAppleBillingApiError {
  if (!(error instanceof BillingApiError)) {
    return {
      message: null,
      parsedError: null,
    };
  }

  const parsedError = parseAppleVerifyError(error.body);
  return {
    message: getAppleVerifyErrorMessage(parsedError) ?? error.message ?? null,
    parsedError,
  };
}

export async function fetchSubscriptionStatus(
  userId: string,
  walletAddress: string,
  signMessage: (message: string) => Promise<string>,
  options: FetchSubscriptionStatusOptions = {}
): Promise<SubscriptionStatusResponse> {
  if (!walletAddress || !signMessage) {
    throw new Error('Wallet auth is required for subscription status');
  }

  const normalizedWalletAddress = walletAddress.trim().toLowerCase();
  if (!normalizedWalletAddress) {
    throw new Error('Wallet auth is required for subscription status');
  }

  const authMessage = buildAuthMessage('subscription_status');
  const signature = await signSubscriptionAuthMessage(signMessage, authMessage);
  const url = new URL(buildUrl(SUBSCRIPTION_STATUS_PATH));
  url.searchParams.set('userId', userId);
  if (options.appleEnvironment) {
    url.searchParams.set('appleEnvironment', options.appleEnvironment);
  }
  if (options.live) {
    url.searchParams.set('refresh', 'live');
  }

  const { response, payload } = await fetchJsonWithTimeout<SubscriptionStatusResponse>({
    url: url.toString(),
    init: {
      headers: {
        Accept: 'application/json',
        ...(buildWalletAuthHeaders(
          normalizedWalletAddress,
          authMessage,
          signature
        ) as Record<string, string>),
      },
    },
    timeoutMessage: 'Timed out while checking subscription status. Please try again.',
  });

  if (!response.ok) {
    const errorMessage =
      (payload && (payload.error as string)) ||
      `Failed to load subscription status (${response.status})`;
    throw new BillingApiError(errorMessage, response.status, payload);
  }

  return (payload || { has_subscription: false }) as SubscriptionStatusResponse;
}

export async function createStripePortalSession(params: {
  userId: string;
  walletAddress: string;
  signMessage: (message: string) => Promise<string>;
  returnUrl: string;
}): Promise<string> {
  const normalizedWalletAddress = params.walletAddress.trim().toLowerCase();
  if (!normalizedWalletAddress || !params.signMessage) {
    throw new Error('Wallet auth is required for Stripe portal access');
  }

  const authMessage = buildAuthMessage('stripe_create_portal_session');
  const signature = await signSubscriptionAuthMessage(params.signMessage, authMessage);

  const response = await fetch(buildUrl(STRIPE_PORTAL_PATH), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(buildWalletAuthHeaders(
        normalizedWalletAddress,
        authMessage,
        signature
      ) as Record<string, string>),
    },
    body: JSON.stringify({
      userId: params.userId,
      returnUrl: params.returnUrl,
      walletAddress: normalizedWalletAddress,
      authMessage,
      signature,
    }),
  });

  const payload = (await response.json().catch(() => null)) as
    | { url?: string; error?: string }
    | null;

  if (!response.ok || !payload?.url) {
    const payloadMessage =
      payload && typeof (payload as { message?: unknown }).message === 'string'
        ? ((payload as { message?: string }).message as string)
        : undefined;
    const errorMessage =
      payload?.error ||
      payloadMessage ||
      `Failed to create Stripe portal session (${response.status})`;
    throw new BillingApiError(errorMessage, response.status, payload);
  }

  return payload.url;
}

export async function verifyApplePurchase(
  payload: VerifyApplePurchaseRequest
): Promise<SubscriptionStatusResponse> {
  if (!payload.walletAddress) {
    throw new Error('walletAddress is required for Apple IAP verification');
  }
  if (!payload.signMessage) {
    throw new Error('Wallet auth is required for Apple IAP verification');
  }

  const normalizedWalletAddress = payload.walletAddress.trim().toLowerCase();
  const authMessage = buildAuthMessage('apple_iap_verify');
  const signature = await signSubscriptionAuthMessage(payload.signMessage, authMessage);

  const body = {
    platform: 'ios',
    environment: payload.environment ?? DEFAULT_APPLE_ENVIRONMENT,
    userId: payload.userId,
    walletAddress: normalizedWalletAddress,
    authMessage,
    signature,
    signedTransaction: payload.signedTransaction,
    productId: payload.productId,
    appAccountToken: payload.appAccountToken,
    debugSessionId: payload.debugSessionId,
    debugStep: payload.debugStep,
  };

  const { response, payload: json } = await fetchJsonWithTimeout<SubscriptionStatusResponse>({
    url: buildUrl(APPLE_VERIFY_PATH),
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(buildWalletAuthHeaders(
          normalizedWalletAddress,
          authMessage,
          signature
        ) as Record<string, string>),
        ...(payload.debugSessionId
          ? { 'x-apple-iap-debug-session': payload.debugSessionId }
          : {}),
      },
      body: JSON.stringify(body),
    },
    timeoutMessage:
      'Timed out while verifying your Apple purchase. Pull to refresh or try again in a moment.',
  });

  if (!response.ok) {
    const errorMessage =
      (json && (json.error as string)) ||
      `Failed to verify Apple purchase (${response.status})`;
    throw new BillingApiError(errorMessage, response.status, json);
  }

  return (json || { has_subscription: false }) as SubscriptionStatusResponse;
}
