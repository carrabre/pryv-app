/**
 * Stripe Service
 * Handles Stripe checkout sessions, subscription status, and customer portal
 * Uses wallet signature authentication for mobile apps
 */

import * as WebBrowser from 'expo-web-browser';

import {
  getExistingSubscriptionMessage,
  isExistingSubscriptionErrorMessage,
} from '@/subscriptions/constants';

const APP_SCHEME = process.env.EXPO_PUBLIC_APP_SCHEME || 'pryvapp';
const API_BASE_URL = (process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL || '').replace(/\/+$/, '');
const SUCCESS_CLOSE_REDIRECT = API_BASE_URL
  ? `${API_BASE_URL}/mobile/success-close?session_id={CHECKOUT_SESSION_ID}&redirect=${encodeURIComponent(
      `${APP_SCHEME}://close`
    )}`
  : undefined;
const CANCEL_REDIRECT = `${APP_SCHEME}://chat?cancelled=true`;

const debugLog = (...args: unknown[]) => {
  if (!__DEV__) {
    return;
  }
  console.log(...args);
};

export interface CreateCheckoutParams {
  walletAddress: string;
  signMessage: (message: string) => Promise<string>;
  priceId?: string;
  tier?: 'basic' | 'pro';
}

export interface CheckoutResponse {
  sessionId: string;
  url: string;
}

interface CheckoutErrorPayload {
  error?: string;
  message?: string;
  provider?: string;
  subscription?: {
    provider?: string;
  };
}

export interface SubscriptionStatus {
  hasSubscription: boolean;
  provider?: 'apple' | 'stripe' | string;
  status?: string;
  access?: boolean;
  lifecycleStatus?: string;
  lifecycle_status?: string;
  willRenew?: boolean;
  will_renew?: boolean;
  periodEnd?: number;
  currentPeriodEnd?: number;
  currentPeriodStart?: number;
  expiresAt?: number;
  startedAt?: number;
  renewsAt?: number | null;
  endedAt?: number | null;
  cancelRequestedAt?: number | null;
  cancelledAt?: number | null;
  gracePeriodEndsAt?: number | null;
  billingRetryStartedAt?: number | null;
  holdStartedAt?: number | null;
  pausedFrom?: number | null;
  pausedUntil?: number | null;
  lastRenewedAt?: number | null;
  lastChangedAt?: number | null;
  lastStoreEventAt?: number | null;
  lastVerifiedAt?: number | null;
  updatedAt?: number | null;
  tier?: 'free' | 'basic' | 'pro';
  productId?: string;
  priceId?: string;
  planId?: string;
  subscriptionId?: string;
  isActive?: boolean;
  usdLeftInPeriod?: number;
  usdSpentInPeriod?: number;
  maxUsdSpent?: number;
  cancelAtPeriodEnd?: boolean;
  cancelAt?: number;
  canceledAt?: number;
  cancel_at_period_end?: boolean;
  cancel_at?: number;
  canceled_at?: number;
  ui_state?: string;
  uiState?: string;
  has_pending_update?: boolean;
  willAutoRenew?: boolean;
  will_auto_renew?: boolean;
  change?: {
    type?: string | null;
    effectiveNow?: boolean;
    effective_now?: boolean;
    effectiveAt?: number | null;
    effective_at?: number | null;
    fromTier?: string | null;
    from_tier?: string | null;
    toTier?: string | null;
    to_tier?: string | null;
  } | null;
  pendingChange?: {
    type?: string | null;
    effectiveNow?: boolean;
    effective_now?: boolean;
    effectiveAt?: number | null;
    effective_at?: number | null;
    fromTier?: string | null;
    from_tier?: string | null;
    toTier?: string | null;
    to_tier?: string | null;
  } | null;
  pending_change?: {
    type?: string | null;
    effectiveNow?: boolean;
    effective_now?: boolean;
    effectiveAt?: number | null;
    effective_at?: number | null;
    fromTier?: string | null;
    from_tier?: string | null;
    toTier?: string | null;
    to_tier?: string | null;
  } | null;
  management?: {
    provider?: string | null;
    canManage?: boolean;
    can_manage?: boolean;
    label?: string | null;
  } | null;
}

/**
 * Signs an authentication message for API requests
 * Returns signature and timestamp for auth headers
 * 
 * Message format: `pryv-auth:${walletAddress}:${timestamp}`
 * This matches the EIP-191 authentication used elsewhere in the app
 */
async function signAuthMessage(
  walletAddress: string,
  signMessageFn: (message: string) => Promise<string>
): Promise<{ signature: string; timestamp: number }> {
  const timestamp = Date.now();
  const message = `pryv-auth:${walletAddress.toLowerCase()}:${timestamp}`;
  
  debugLog('🔐 [STRIPE] Signing auth message:', message);
  
  const signature = await signMessageFn(message);
  
  debugLog('✅ [STRIPE] Message signed successfully');
  
  return { signature, timestamp };
}

/**
 * Creates a Stripe checkout session for the user
 * 
 * @param params.walletAddress - User's wallet address
 * @param params.signMessage - Function to sign messages with wallet
 * @param params.priceId - Optional Stripe price ID
 * @param params.tier - Optional tier ('basic' or 'pro')
 * @returns Session ID and checkout URL
 */
export async function createCheckoutSession(
  params: CreateCheckoutParams
): Promise<CheckoutResponse> {
  const { walletAddress, signMessage, priceId, tier } = params;
  
  debugLog('💳 [STRIPE] Creating checkout session:', { 
    walletAddress, 
    priceId, 
    tier 
  });

  if (!API_BASE_URL) {
    throw new Error('EXPO_PUBLIC_TEE_ENCLAVE_URL is not configured');
  }
  
  // Sign authentication message
  const { signature, timestamp } = await signAuthMessage(walletAddress, signMessage);
  
  // Prepare request body
  const body: any = {
    walletAddress: walletAddress.toLowerCase(),
    // Tell the backend to save the subscription before deep-linking back to the app
    successRedirect: SUCCESS_CLOSE_REDIRECT,
    cancelRedirect: CANCEL_REDIRECT,
  };
  
  if (priceId) {
    body.priceId = priceId;
  }
  
  if (tier) {
    body.tier = tier;
  }
  
  // Make API request
  const url = `${API_BASE_URL}/api/mobile/subscribe-simple`;
  debugLog('🌐 [STRIPE] POST', url);
  
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-wallet-address': walletAddress.toLowerCase(),
      'x-auth-sig': signature,
      'x-auth-ts': timestamp.toString(),
    },
    body: JSON.stringify(body),
  });
  
  debugLog('📡 [STRIPE] Response status:', response.status);
  
  if (!response.ok) {
    const responseText = await response.text().catch(() => '');
    let errorData: CheckoutErrorPayload | null = null;

    if (responseText) {
      try {
        errorData = JSON.parse(responseText) as CheckoutErrorPayload;
      } catch {
        errorData = null;
      }
    }

    const rawMessage =
      errorData?.error?.trim() ||
      errorData?.message?.trim() ||
      responseText.trim() ||
      '';
    const provider = errorData?.provider ?? errorData?.subscription?.provider;

    console.error('❌ [STRIPE] Checkout session creation failed:', errorData ?? responseText);

    if (response.status === 409 || isExistingSubscriptionErrorMessage(rawMessage)) {
      throw new Error(getExistingSubscriptionMessage(provider));
    }

    throw new Error(rawMessage || `HTTP ${response.status}: Failed to create checkout session`);
  }
  
  const data = await response.json();
  
  if (!data.sessionId || !data.url) {
    console.error('❌ [STRIPE] Invalid response:', data);
    throw new Error('Invalid response from server: missing sessionId or url');
  }
  
  debugLog('✅ [STRIPE] Checkout session created:', data.sessionId);
  
  return data;
}

/**
 * Opens the Stripe checkout page in browser
 * Returns to app via deep link on completion
 * 
 * @param params - Same params as createCheckoutSession
 * @returns 'success', 'cancelled', or 'error'
 */
export async function openStripeCheckout(
  params: CreateCheckoutParams
): Promise<'success' | 'cancelled' | 'error'> {
  try {
    debugLog('🚀 [STRIPE] Opening checkout flow');
    
    // Create checkout session
    const { url } = await createCheckoutSession(params);
    
    if (!url) {
      throw new Error('No checkout URL returned');
    }
    
    debugLog('🌐 [STRIPE] Opening browser:', url);
    
    // Open in-app browser
    const result = await WebBrowser.openBrowserAsync(url, {
      // iOS options
      controlsColor: '#000000',
      dismissButtonStyle: 'close',
      readerMode: false,
      
      // Android options
      showTitle: true,
      enableBarCollapsing: false,
      
      // Common options
      toolbarColor: '#ffffff',
      enableDefaultShareMenuItem: false,
    });
    
    debugLog('📱 [STRIPE] Browser result:', result.type);
    
    // Browser was closed
    if (result.type === 'cancel') {
      debugLog('⚠️ [STRIPE] User cancelled checkout');
      return 'cancelled';
    }
    
    // Browser was dismissed (user might have completed or cancelled)
    if (result.type === 'dismiss') {
      debugLog('✅ [STRIPE] Browser dismissed (likely completed)');
      return 'success';
    }
    
    return 'success';
  } catch (error: any) {
    console.error('❌ [STRIPE] Error opening checkout:', error);
    return 'error';
  }
}

/**
 * Gets the current subscription status for a wallet
 * 
 * @param walletAddress - User's wallet address
 * @param signMessage - Function to sign messages with wallet
 * @returns Subscription status or null if none found
 */
export async function getSubscriptionStatus(
  walletAddress: string,
  signMessage: (message: string) => Promise<string>
): Promise<SubscriptionStatus | null> {
  try {
    if (!API_BASE_URL) {
      throw new Error('EXPO_PUBLIC_TEE_ENCLAVE_URL is not configured');
    }

    debugLog('📊 [STRIPE] Fetching subscription status');
    
    const { signature, timestamp } = await signAuthMessage(walletAddress, signMessage);
    const requestUrl =
      `${API_BASE_URL}/api/mobile/subscription-status` +
      `?walletAddress=${encodeURIComponent(walletAddress)}`;
    debugLog('🌐 [STRIPE] GET /api/mobile/subscription-status', { requestUrl });

    const response = await fetch(requestUrl, {
      headers: {
        Accept: 'application/json',
        'x-wallet-address': walletAddress.toLowerCase(),
        'x-auth-sig': signature,
        'x-auth-ts': timestamp.toString(),
      },
    });
    const responseText = await response.text();

    debugLog('📡 [STRIPE] Subscription status response:', response.status);
    
    if (!response.ok) {
      console.error('⚠️ [STRIPE] Subscription status check failed:', {
        status: response.status,
        body: responseText,
      });
      throw new Error(
        `subscription-status failed: ${response.status} ${responseText || 'Empty response body'}`
      );
    }

    const data = responseText ? (JSON.parse(responseText) as SubscriptionStatus) : null;
    debugLog('✅ [STRIPE] Subscription status:', data);
    
    return data;
  } catch (error) {
    console.error('❌ [STRIPE] Error getting subscription status:', error);
    return null;
  }
}

const parsePortalErrorMessage = (payload: any): string | undefined => {
  if (!payload) {
    return undefined;
  }

  if (typeof payload.error === 'string') {
    return payload.error;
  }

  if (typeof payload.message === 'string') {
    return payload.message;
  }

  const nestedDetails = payload.details;

  if (typeof nestedDetails === 'string') {
    try {
      const parsed = JSON.parse(nestedDetails);
      if (parsed?.error?.message && typeof parsed.error.message === 'string') {
        return parsed.error.message;
      }
    } catch {
      return nestedDetails;
    }
  } else if (
    nestedDetails &&
    typeof nestedDetails === 'object' &&
    typeof (nestedDetails as any).error?.message === 'string'
  ) {
    return (nestedDetails as any).error.message as string;
  }

  return undefined;
};

/**
 * Opens the Stripe Customer Portal for subscription management
 * User can update payment method, cancel subscription, etc.
 * 
 * @param walletAddress - User's wallet address
 * @param signMessage - Function to sign messages with wallet
 * @param userId - User's hash identifier (64-character hex hash)
 */
export async function openCustomerPortal(
  walletAddress: string,
  signMessage: (message: string) => Promise<string>,
  userId: string
): Promise<void> {
  try {
    debugLog('🔧 [STRIPE] Opening customer portal for user:', userId);
    
    const { signature, timestamp } = await signAuthMessage(walletAddress, signMessage);
    
    const url = `${API_BASE_URL}/api/mobile/create-portal-session`;
    debugLog('🌐 [STRIPE] POST', url);

    const body: Record<string, unknown> = {
      walletAddress: walletAddress.toLowerCase(),
      returnUrl: `${APP_SCHEME}://manage`,
    };

    if (userId) {
      body.userId = userId;
    }
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-wallet-address': walletAddress.toLowerCase(),
        'x-auth-sig': signature,
        'x-auth-ts': timestamp.toString(),
      },
      body: JSON.stringify(body),
    });
    
    debugLog('📡 [STRIPE] Portal response:', response.status);

    const payload = await response.json().catch(() => null);
    
    if (!response.ok) {
      const errorMessage =
        parsePortalErrorMessage(payload) || 'Failed to create portal session';
      console.error('❌ [STRIPE] Portal creation failed:', payload);
      throw new Error(errorMessage);
    }
    
    const portalUrl = payload?.url;
    
    if (!portalUrl || typeof portalUrl !== 'string') {
      throw new Error('No portal URL returned');
    }
    
    debugLog('🌐 [STRIPE] Opening portal:', portalUrl);
    
    await WebBrowser.openBrowserAsync(portalUrl, {
      controlsColor: '#000000',
      dismissButtonStyle: 'close',
      toolbarColor: '#ffffff',
    });
    
    debugLog('✅ [STRIPE] Customer portal opened');
  } catch (error: any) {
    console.error('❌ [STRIPE] Error opening customer portal:', error);
    throw error;
  }
}
