import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ALLOW_LEGACY_AUTH_QUERY,
  buildAuthMessage,
  buildWalletAuthHeaders,
  generateUuid,
} from '@/utils/api';
import {
  APP_ACCOUNT_TOKEN_PREFIX,
  AppleEnvironment,
  DEFAULT_APPLE_ENVIRONMENT,
  SUBSCRIPTION_API_BASE,
  Tier,
} from './constants';

const SUBSCRIPTION_STATUS_PATH = '/subscription-status';
const APPLE_VERIFY_PATH = '/apple-iap/verify';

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

export interface SubscriptionStatusResponse {
  has_subscription: boolean;
  status?: string;
  subscription_id?: string;
  tier?: 'free' | Tier;
  plan_id?: string;
  provider?: 'apple' | 'stripe' | string;
  updated_at?: number;
  expires_at?: number;
  current_period_start?: number;
  current_period_end?: number;
  cancel_at_period_end?: boolean;
  cancel_at?: number | null;
  has_pending_update?: boolean;
  ui_state?: string;
  previous_plan_id?: string | null;
  previous_tier?: 'free' | Tier | null;
  plan_change?: string | null;
  plan_changed_at?: number | null;
  [key: string]: unknown;
}

export interface VerifyApplePurchaseRequest {
  userId: string;
  walletAddress: string;
  platform?: 'ios';
  environment?: AppleEnvironment;
  signedTransaction: string;
  productId: string;
  appAccountToken?: string;
}

export const getAppAccountTokenStorageKey = (userId: string) =>
  `${APP_ACCOUNT_TOKEN_PREFIX}${userId}`;

export async function getOrCreateAppAccountToken(userId: string): Promise<string> {
  const key = getAppAccountTokenStorageKey(userId);
  const existing = await AsyncStorage.getItem(key);
  if (existing) {
    return existing;
  }
  const token = generateUuid();
  await AsyncStorage.setItem(key, token);
  return token;
}

export async function fetchSubscriptionStatus(
  userId: string,
  walletAddress: string,
  signMessage: (message: string) => Promise<string>
): Promise<SubscriptionStatusResponse> {
  if (!walletAddress || !signMessage) {
    throw new Error('Wallet auth is required for subscription status');
  }

  const normalizedWalletAddress = walletAddress.trim().toLowerCase();
  if (!normalizedWalletAddress) {
    throw new Error('Wallet auth is required for subscription status');
  }

  const authMessage = buildAuthMessage('subscription_status_read');
  const signature = await signMessage(authMessage);
  const url = new URL(buildUrl(SUBSCRIPTION_STATUS_PATH));
  url.searchParams.set('userId', userId);
  if (ALLOW_LEGACY_AUTH_QUERY) {
    url.searchParams.set('walletAddress', normalizedWalletAddress);
    url.searchParams.set('message', authMessage);
    url.searchParams.set('signature', signature);
  }

  const response = await fetch(url.toString(), {
    headers: {
      ...buildWalletAuthHeaders(normalizedWalletAddress, authMessage, signature),
      Accept: 'application/json',
    },
  });
  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const errorMessage =
      (payload && (payload.error as string)) ||
      `Failed to load subscription status (${response.status})`;
    throw new Error(errorMessage);
  }

  return (payload || { has_subscription: false }) as SubscriptionStatusResponse;
}

export async function verifyApplePurchase(
  payload: VerifyApplePurchaseRequest
): Promise<SubscriptionStatusResponse> {
  if (!payload.walletAddress) {
    throw new Error('walletAddress is required for Apple IAP verification');
  }

  const normalizedWalletAddress = payload.walletAddress.trim().toLowerCase();

  const body = {
    platform: 'ios',
    environment: payload.environment ?? DEFAULT_APPLE_ENVIRONMENT,
    userId: payload.userId,
    walletAddress: normalizedWalletAddress,
    signedTransaction: payload.signedTransaction,
    productId: payload.productId,
    appAccountToken: payload.appAccountToken,
  };

  const response = await fetch(buildUrl(APPLE_VERIFY_PATH), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const json = await response.json().catch(() => null);

  if (!response.ok) {
    const errorMessage =
      (json && (json.error as string)) ||
      `Failed to verify Apple purchase (${response.status})`;
    throw new Error(errorMessage);
  }

  return (json || { has_subscription: false }) as SubscriptionStatusResponse;
}
