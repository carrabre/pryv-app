import { TEE_ENCLAVE_URL } from '@/constants/api';
import { Platform } from 'react-native';

export type Tier = 'basic' | 'pro';
export type SubscriptionPurchasePlatform = 'apple' | 'none' | 'stripe';
export interface SubscriptionApiTarget {
  baseUrl: string;
  host: string | null;
  target: string;
  isMissing: boolean;
  isLoopback: boolean;
}

export interface SubscriptionProduct {
  tier: Tier;
  productId: string;
  title: string;
  subtitle: string;
  price: number;
  currency: string;
  formattedPrice: string;
  durationLabel: string;
  features: string[];
}

export const SUBSCRIPTION_GROUP = 'Pryv';
export const SUBSCRIPTION_DURATION = '1 Month';
export const APPLE_PURCHASE_SYNC_PENDING_MESSAGE =
  'Apple finished the purchase flow, but Pryv could not confirm it with the server yet. Pull to refresh in a moment.';
export const GENERIC_EXISTING_SUBSCRIPTION_MESSAGE =
  'This account already has an active subscription. Use Manage Subscription instead of purchasing again.';

export const TIER_TO_PRODUCT_ID: Record<Tier, string> = {
  basic: 'pryv.basic',
  pro: 'pryv.pro',
};

export const SUBSCRIPTION_PRODUCTS: SubscriptionProduct[] = [
  {
    tier: 'basic',
    productId: TIER_TO_PRODUCT_ID.basic,
    title: 'Pryv Basic',
    subtitle: 'Core private AI access',
    price: 13.99,
    currency: 'USD',
    formattedPrice: '$13.99 / month',
    durationLabel: SUBSCRIPTION_DURATION,
    features: [
      '200-1200 private AI messages per month',
      'Full access to Pryv Basic chat experience',
      'PII scrubbing for text, images, and PDFs',
    ],
  },
  {
    tier: 'pro',
    productId: TIER_TO_PRODUCT_ID.pro,
    title: 'Pryv Pro',
    subtitle: 'For heavy private workloads',
    price: 29.99,
    currency: 'USD',
    formattedPrice: '$29.99 / month',
    durationLabel: SUBSCRIPTION_DURATION,
    features: [
      '1,300-3,000 messages per month',
      'Priority routing to newest AI models',
      'First access to the Pryv API & support',
    ],
  },
];

export type AppleEnvironment = 'Sandbox' | 'Production';

export function normalizeAppleEnvironment(
  value?: string | null
): AppleEnvironment | null {
  const normalized = (value || '').trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'sandbox') {
    return 'Sandbox';
  }
  if (normalized === 'production') {
    return 'Production';
  }
  return null;
}

export function resolveAppleEnvironment(
  rawValue = process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT
): AppleEnvironment {
  return normalizeAppleEnvironment(rawValue) ?? 'Sandbox';
}

export const DEFAULT_APPLE_ENVIRONMENT = resolveAppleEnvironment();
export const APPLE_IAP_ENVIRONMENT_IS_EXPLICIT =
  normalizeAppleEnvironment(process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT) !== null;

export const APPLE_IAP_ENABLED =
  process.env.EXPO_PUBLIC_APPLE_IAP_ENABLED !== 'false';
const isPublicEnvFlagEnabled = (value?: string | null) =>
  ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
export const APPLE_IAP_DEBUG_PANEL_ENABLED =
  isPublicEnvFlagEnabled(process.env.EXPO_PUBLIC_APPLE_IAP_DEBUG_PANEL);

const isDevelopmentRuntime = () =>
  typeof __DEV__ !== 'undefined' && __DEV__ === true;

export function isAppleIapSandboxForcePurchaseFlowEnabled(
  rawValue = process.env.EXPO_PUBLIC_APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW,
  environment = DEFAULT_APPLE_ENVIRONMENT
): boolean {
  return rawValue === 'true' && environment === 'Sandbox' && isDevelopmentRuntime();
}

export const APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW =
  isAppleIapSandboxForcePurchaseFlowEnabled();

export function isAppleIapLocalBackendAllowed(
  rawValue = process.env.EXPO_PUBLIC_APPLE_IAP_ALLOW_LOCAL_BACKEND
): boolean {
  return rawValue === 'true';
}

export const APPLE_IAP_ALLOW_LOCAL_BACKEND = isAppleIapLocalBackendAllowed();
export const STRIPE_CHECKOUT_ENABLED =
  process.env.EXPO_PUBLIC_STRIPE_CHECKOUT_ENABLED !== 'false';
export const STRIPE_PORTAL_RETURN_URL = 'https://pryv.xyz/manage';

const normalizeSubscriptionApiBase = (value?: string | null) =>
  (value || '').trim().replace(/\/+$/, '');

const isPrivateIpv4Host = (host: string) => {
  const octets = host.split('.').map((part) => Number(part));
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part))) {
    return false;
  }

  if (octets[0] === 10) {
    return true;
  }

  if (octets[0] === 127) {
    return true;
  }

  if (octets[0] === 192 && octets[1] === 168) {
    return true;
  }

  return octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31;
};

export function resolveSubscriptionApiTarget(
  rawBaseUrl = process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL
): SubscriptionApiTarget {
  const baseUrl = normalizeSubscriptionApiBase(rawBaseUrl);
  if (!baseUrl) {
    return {
      baseUrl: '',
      host: null,
      target: '(missing)',
      isMissing: true,
      isLoopback: false,
    };
  }

  let host: string | null = null;

  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    host = null;
  }

  const normalizedHost = host?.replace(/^\[|\]$/g, '') ?? null;
  const isLoopbackHost = Boolean(
    normalizedHost &&
      (normalizedHost === 'localhost' ||
        normalizedHost === '0.0.0.0' ||
        normalizedHost === '::1' ||
        normalizedHost.endsWith('.local') ||
        isPrivateIpv4Host(normalizedHost))
  );

  return {
    baseUrl,
    host: normalizedHost,
    target: normalizedHost || baseUrl,
    isMissing: false,
    isLoopback: isLoopbackHost,
  };
}

export const SUBSCRIPTION_API_BASE = TEE_ENCLAVE_URL || '';

export const APP_ACCOUNT_TOKEN_PREFIX = 'pryv_app_account_token_';
export const STRIPE_SUBSCRIPTION_CACHE_PREFIX = 'pryv_stripe_subscription_';

export const isIos = Platform.OS === 'ios';

export function resolveSubscriptionPurchasePlatform(params: {
  appleIapEnabled: boolean;
  platformOs: string;
  stripeCheckoutEnabled: boolean;
}): SubscriptionPurchasePlatform {
  const { appleIapEnabled, platformOs, stripeCheckoutEnabled } = params;

  if (platformOs === 'ios') {
    return appleIapEnabled ? 'apple' : 'none';
  }

  return stripeCheckoutEnabled ? 'stripe' : 'none';
}

export function getExistingSubscriptionMessage(provider?: string | null) {
  const normalizedProvider = String(provider ?? '').trim().toLowerCase();

  if (normalizedProvider === 'apple') {
    return 'This account already has an active Apple subscription. Open Apple subscription management instead of purchasing again.';
  }

  if (normalizedProvider === 'stripe') {
    return 'This account already has an active Stripe subscription. Use Stripe billing management instead of purchasing again.';
  }

  return GENERIC_EXISTING_SUBSCRIPTION_MESSAGE;
}

export function isExistingSubscriptionErrorMessage(message?: string | null) {
  const normalizedMessage = String(message ?? '').trim().toLowerCase();

  if (!normalizedMessage) {
    return false;
  }

  return (
    normalizedMessage.includes('already has an active subscription') ||
    normalizedMessage.includes('already has an active apple subscription') ||
    normalizedMessage.includes('already has an active stripe subscription') ||
    /already.*subscr/i.test(normalizedMessage) ||
    normalizedMessage.includes('active subscription')
  );
}
