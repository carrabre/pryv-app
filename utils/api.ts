/**
 * API Client Utilities
 * Error handling and helper functions for API calls
 */

import NetInfo from '@react-native-community/netinfo';
import { buildTeeEnclaveUrl } from '@/constants/api';

export class ChatSDKError extends Error {
  constructor(
    public code: string,
    public cause?: string
  ) {
    super(`ChatSDK Error: ${code}${cause ? ` - ${cause}` : ''}`);
    this.name = 'ChatSDKError';
  }
}

const getSecureRandomBytes = (size: number): Uint8Array => {
  const bytes = new Uint8Array(size);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  throw new Error('Secure random generator is unavailable in this runtime.');
};

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Fetch with error handling and offline detection
 */
export async function fetchWithErrorHandlers(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  try {
    // Check network connectivity
    const netInfo = await NetInfo.fetch();
    if (!netInfo.isConnected) {
      throw new ChatSDKError('offline:chat', 'No internet connection');
    }

    const response = await fetch(input, init);

    if (!response.ok) {
      let errorData;
      try {
        errorData = await response.json();
      } catch {
        throw new ChatSDKError(
          'http_error',
          `HTTP ${response.status}: ${response.statusText}`
        );
      }

      throw new ChatSDKError(
        errorData.code || 'unknown_error',
        errorData.cause || errorData.message
      );
    }

    return response;
  } catch (error) {
    if (error instanceof ChatSDKError) {
      throw error;
    }

    // Network errors
    if (error instanceof TypeError && error.message.includes('Network')) {
      throw new ChatSDKError('network_error', 'Network request failed');
    }

    throw new ChatSDKError('unknown_error', String(error));
  }
}

/**
 * Build API request headers
 */
export function buildApiHeaders(walletAddress?: string, requestId?: string): HeadersInit {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  if (walletAddress) {
    headers['x-wallet-address'] = walletAddress;
  }

  if (requestId) {
    headers['X-Request-Id'] = requestId;
  }

  return headers;
}

export function buildWalletAuthHeaders(
  walletAddress: string,
  authMessage: string,
  signature: string
): HeadersInit {
  return {
    'x-wallet-address': walletAddress.trim().toLowerCase(),
    'x-auth-message': authMessage,
    'x-auth-sig': signature,
  };
}

export function attachWalletQueryAuth(
  url: URL,
  walletAddress: string,
  authMessage: string,
  signature: string
): void {
  url.searchParams.set('walletAddress', walletAddress.trim());
  url.searchParams.set('message', authMessage);
  url.searchParams.set('signature', signature);
}

export const ALLOW_LEGACY_AUTH_QUERY =
  (process.env.EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY || '').toLowerCase() === 'true';

/**
 * Generate UUID v4
 */
export function generateUuid(): string {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  const bytes = getSecureRandomBytes(16);
  // RFC 4122 v4 bit-twiddling.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Build Pryv TEE auth message for protected requests.
 */
export function buildAuthMessage(action: string): string {
  const nonce = generateUuid();
  const ts = new Date().toISOString();
  return `Pryv TEE | action=${action} | nonce=${nonce} | ts=${ts}`;
}

/**
 * Generate unique message ID
 */
export function generateId(): string {
  const randomSuffix = bytesToHex(getSecureRandomBytes(8));
  return `${Date.now()}-${randomSuffix}`;
}

/**
 * Validate user hash format
 * User hash should be a 64-character hexadecimal string (SHA-256)
 */
export function isValidUserHash(hash: string): boolean {
  if (!hash) return false;
  // Must be exactly 64 characters and only contain hex characters (0-9, a-f, A-F)
  return /^[a-fA-F0-9]{64}$/.test(hash);
}

/**
 * Debug user hash for troubleshooting
 */
export function debugUserHash(hash: string): void {
  console.log('🔍 [DEBUG] User Hash Analysis:', {
    length: hash?.length || 0,
    expectedLength: 64,
    isValid: isValidUserHash(hash),
    isHex: /^[a-fA-F0-9]+$/.test(hash || ''),
    firstHalf: hash?.substring(0, 32) || '',
    secondHalf: hash?.substring(32, 64) || '',
    isDuplicated: hash?.substring(0, 32) === hash?.substring(32, 64),
    sample: hash ? `${hash.substring(0, 10)}...${hash.substring(54, 64)}` : 'N/A',
  });
}

/**
 * Calculate usage percentage from spent and max values
 * Returns a formatted percentage string (e.g., "45%")
 */
export function calculateUsagePercentage(spent: number, max: number): string {
  if (!max || max <= 0) return '0%';
  const percentage = Math.min(100, Math.max(0, (spent / max) * 100));
  return `${Math.round(percentage)}%`;
}
