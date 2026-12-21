import { PII_SETTINGS_STORAGE_KEY } from '@/constants/pii';
import {
  APP_ACCOUNT_TOKEN_PREFIX,
  STRIPE_SUBSCRIPTION_CACHE_PREFIX,
} from '@/subscriptions/constants';

export const USER_HASH_STORAGE_KEY_PREFIX = 'pryv_user_hash_';
export const ACTIVE_USER_HASH_STORAGE_KEY = 'pryv_active_user_hash';
export const LOGOUT_MARKER_STORAGE_KEY = 'pryv_explicit_logout';

const THIRDWEB_STORAGE_PREFIXES = [
  'walletToken-',
  'thirdwebEwsWalletUserId-',
  'thirdwebEwsWalletUserDetails-',
  'walletConnectSessions-',
  'thirdweb_guest_session_id_',
  'passkey-credential-id-',
];

export const shouldClearThirdwebStorageKey = (key: string) =>
  key.startsWith('thirdweb:') ||
  key === 'tw:connected-wallet-params' ||
  key === 'lastAuthProvider' ||
  THIRDWEB_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));

export const getAuthStorageKeysToClear = (keys: readonly string[]) =>
  keys.filter(
    (key) =>
      key.startsWith(USER_HASH_STORAGE_KEY_PREFIX) ||
      key === ACTIVE_USER_HASH_STORAGE_KEY ||
      key === LOGOUT_MARKER_STORAGE_KEY ||
      key.startsWith(APP_ACCOUNT_TOKEN_PREFIX) ||
      key.startsWith(STRIPE_SUBSCRIPTION_CACHE_PREFIX) ||
      key.startsWith('pryv_password_verified_') ||
      key === 'walletAddress' ||
      shouldClearThirdwebStorageKey(key) ||
      key === PII_SETTINGS_STORAGE_KEY ||
      key.startsWith(`${PII_SETTINGS_STORAGE_KEY}:`)
  );
