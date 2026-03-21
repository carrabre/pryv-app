/**
 * Account Provider
 * Manages wallet authentication and user data
 * 
 * EIP-191 Authentication Flow:
 * ============================
 * This provider implements secure wallet-based authentication using EIP-191 signed messages.
 *
 * Frontend (this file):
 * 1. Creates a unique TEE auth message:
 *    "Pryv TEE | action=<action> | nonce=<uuid> | ts=<iso8601>"
 * 2. Calls account.signMessage() which automatically applies EIP-191 format:
 *    - Prepends: "\x19Ethereum Signed Message:\n" + len(message)
 *    - This prevents signatures from being valid transactions
 * 3. Sends: walletAddress, original message, and signature to backend
 * 
 * Backend (must match):
 * 1. Receives: walletAddress, message, signature
 * 2. Uses viem's verifyMessage({ address, message, signature })
 * 3. viem automatically expects and validates EIP-191 format
 * 4. Returns userHash if signature is valid
 * 
 * Example backend code (Node.js with viem):
 * ```typescript
 * import { verifyMessage } from 'viem'
 * 
 * const isValid = await verifyMessage({
 *   address: walletAddress as Address,
 *   message: message,              // Original message (viem adds EIP-191 prefix internally)
 *   signature: signature as Hex
 * })
 * ```
 * 
 * Security Notes:
 * - UUID ensures each signature is unique (prevents replay attacks)
 * - EIP-191 format prevents signatures from being valid transactions
 * - Message should be verified on backend before any action is taken
 */

import React, { createContext, useContext, useEffect, useState, ReactNode, useRef, useCallback } from 'react';
import { useActiveAccount, useActiveWallet, useAutoConnect, useDisconnect, useIsAutoConnecting } from 'thirdweb/react';
import type { Account, Wallet } from 'thirdweb/wallets';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildTeeEnclaveUrl, TEE_ENCLAVE_URL } from '@/constants/api';
import { chain, client, wallets, WALLET_AUTO_CONNECT_TIMEOUT_MS } from '@/lib/thirdweb';
import {
  attachWalletQueryAuth,
  buildAuthMessage,
  buildWalletAuthHeaders,
  isValidUserHash,
} from '@/utils/api';
import { getWalletBootstrapState, hasWalletSigner } from '@/utils/accountBootstrap';
import {
  ACTIVE_USER_HASH_STORAGE_KEY,
  LOGOUT_MARKER_STORAGE_KEY,
  USER_HASH_STORAGE_KEY_PREFIX,
  getAuthStorageKeysToClear,
} from '@/utils/authStorage';

const normalizeWalletAddress = (address?: string) => address?.trim().toLowerCase() || '';

const getUserHashStorageKey = (address?: string) => {
  const normalizedAddress = normalizeWalletAddress(address);
  return normalizedAddress ? `${USER_HASH_STORAGE_KEY_PREFIX}${normalizedAddress}` : '';
};

const cacheUserHash = async (address: string, hash: string) => {
  const key = getUserHashStorageKey(address);
  if (!key) return;
  try {
    await AsyncStorage.setItem(key, hash);
  } catch (err) {
    console.warn('⚠️ [AUTH] Failed to cache user hash:', err);
  }
};

const loadCachedUserHash = async (address: string) => {
  const key = getUserHashStorageKey(address);
  if (!key) return null;
  try {
    return await AsyncStorage.getItem(key);
  } catch (err) {
    console.warn('⚠️ [AUTH] Failed to read cached user hash:', err);
    return null;
  }
};

const persistAuthenticatedSession = async (address: string, hash: string) => {
  await cacheUserHash(address, hash);

  try {
    await AsyncStorage.multiSet([
      [ACTIVE_USER_HASH_STORAGE_KEY, hash],
      ['walletAddress', address.trim()],
    ]);
  } catch (err) {
    console.warn('⚠️ [AUTH] Failed to cache authenticated session:', err);
  }

  try {
    await AsyncStorage.removeItem(LOGOUT_MARKER_STORAGE_KEY);
  } catch (err) {
    console.warn('⚠️ [AUTH] Failed to clear logout marker:', err);
  }
};

export interface User {
  id: string;
  walletAddress: string;
  tier: 'free' | 'basic' | 'pro';
  usdLeftInPeriod: number;
  usdSpentInPeriod?: number;
  maxUsdSpent?: number;
  email?: string;
  createdAt: number;
}

export interface AccountContextValue {
  account: Account | undefined;
  wallet: Wallet | undefined;
  user: User | null;
  userHash: string | null;
  hasResolvedAuth: boolean;
  hasResolvedWalletBootstrap: boolean;
  isAuthenticated: boolean;
  isWalletAutoConnecting: boolean;
  canSignAuthenticatedRequests: boolean;
  isLoading: boolean;
  walletAddressDisplayString: string;
  error: string | null;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const account = useActiveAccount();
  const wallet = useActiveWallet();
  const { disconnect } = useDisconnect();
  const [userHash, setUserHash] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [hasHydratedSession, setHasHydratedSession] = useState(false);
  const [hasRestoredAuthenticatedSession, setHasRestoredAuthenticatedSession] = useState(false);
  const [isRecoveringStaleSession, setIsRecoveringStaleSession] = useState(false);
  const [walletAutoConnectTimedOut, setWalletAutoConnectTimedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userHashCacheByWalletRef = useRef<Map<string, string>>(new Map());
  const userHashRequestByWalletRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const userFetchRequestRef = useRef<Promise<void> | null>(null);
  const hasFetchedUserRef = useRef(false);
  const authConfigMissingRef = useRef(false);
  const authOperationEpochRef = useRef(0);
  const lastAccountAddressRef = useRef<string | null>(null);
  const lastAuthStateLogKeyRef = useRef<string>('');

  const sleep = useCallback((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)), []);
  const invalidateAuthOperations = useCallback(() => {
    authOperationEpochRef.current += 1;
  }, []);
  const isStaleAuthOperation = useCallback(
    (epoch: number) => authOperationEpochRef.current !== epoch,
    []
  );

  useEffect(() => {
    console.log('🚀 [AUTH] AccountProvider mounted');
    console.log('🚀 [AUTH] Config snapshot', {
      hasTeeUrl: Boolean(TEE_ENCLAVE_URL),
    });
  }, []);

  const walletAutoConnect = useAutoConnect({
    client,
    chain,
    wallets,
    timeout: WALLET_AUTO_CONNECT_TIMEOUT_MS,
    onTimeout: () => {
      console.warn('⚠️ [AUTH] Wallet auto-connect timed out');
      setWalletAutoConnectTimedOut(true);
    },
  });
  const isThirdwebAutoConnecting = useIsAutoConnecting();

  useEffect(() => {
    let isCancelled = false;
    const operationEpoch = authOperationEpochRef.current;

    const hydrateSession = async () => {
      let restoredAuthenticatedSession = false;
      try {
        const wasExplicitlyLoggedOut = await AsyncStorage.getItem(LOGOUT_MARKER_STORAGE_KEY);
        if (wasExplicitlyLoggedOut === '1') {
          console.log('ℹ️  [AUTH] Skipping session restore after explicit logout');
          try {
            await AsyncStorage.removeItem(LOGOUT_MARKER_STORAGE_KEY);
          } catch (err) {
            console.warn('⚠️ [AUTH] Failed to consume logout marker during hydration:', err);
          }
          return;
        }

        const cachedActiveHash = await AsyncStorage.getItem(ACTIVE_USER_HASH_STORAGE_KEY);
        if (
          !isCancelled &&
          !isStaleAuthOperation(operationEpoch) &&
          cachedActiveHash &&
          isValidUserHash(cachedActiveHash)
        ) {
          console.log('⚡️ [AUTH] Restored active user session from storage');
          restoredAuthenticatedSession = true;
          setUserHash(cachedActiveHash);
          return;
        }

        const walletAddress = await AsyncStorage.getItem('walletAddress');
        const cachedWalletHash = walletAddress
          ? await loadCachedUserHash(walletAddress)
          : null;

        if (
          !isCancelled &&
          !isStaleAuthOperation(operationEpoch) &&
          cachedWalletHash &&
          isValidUserHash(cachedWalletHash)
        ) {
          console.log('⚡️ [AUTH] Restored wallet-scoped user hash from storage');
          restoredAuthenticatedSession = true;
          setUserHash(cachedWalletHash);
        }
      } catch (err) {
        console.warn('⚠️ [AUTH] Failed to hydrate session from storage:', err);
      } finally {
        if (!isCancelled) {
          setHasRestoredAuthenticatedSession(restoredAuthenticatedSession);
          setHasHydratedSession(true);
        }
      }
    };

    hydrateSession();

    return () => {
      isCancelled = true;
    };
  }, [isStaleAuthOperation]);

  const resetAuthState = useCallback((options?: { clearWalletHashCache?: boolean }) => {
    invalidateAuthOperations();
    setUserHash(null);
    setUser(null);
    setIsLoading(false);
    setHasRestoredAuthenticatedSession(false);
    setIsRecoveringStaleSession(false);
    setWalletAutoConnectTimedOut(false);
    setError(null);
    if (options?.clearWalletHashCache !== false) {
      userHashCacheByWalletRef.current.clear();
      userHashRequestByWalletRef.current.clear();
    }
    userFetchRequestRef.current = null;
    hasFetchedUserRef.current = false;
  }, [invalidateAuthOperations]);

  const clearAuthStorage = useCallback(async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const keysToRemove = getAuthStorageKeysToClear(keys);
      if (keysToRemove.length) {
        await AsyncStorage.multiRemove(keysToRemove);
      }
      await AsyncStorage.setItem('thirdweb:connected-wallet-ids', '[]');
    } catch (err) {
      console.warn('⚠️ [AUTH] Failed to clear auth storage:', err);
    }
  }, []);

  const logout = useCallback(async () => {
    console.log('🔒 [AUTH] Logging out');
    authConfigMissingRef.current = false;
    invalidateAuthOperations();
    try {
      if (wallet) {
        await disconnect(wallet);
      }
    } catch (err) {
      console.warn('⚠️ [AUTH] Wallet disconnect failed:', err);
    }
    await clearAuthStorage();
    try {
      await AsyncStorage.setItem(LOGOUT_MARKER_STORAGE_KEY, '1');
    } catch (err) {
      console.warn('⚠️ [AUTH] Failed to persist logout marker:', err);
    }
    resetAuthState();
  }, [clearAuthStorage, disconnect, invalidateAuthOperations, resetAuthState, wallet]);

  const recoverFromStaleSession = useCallback(async () => {
    console.warn('⚠️ [AUTH] Cached auth session is stale; clearing local auth state');
    authConfigMissingRef.current = false;
    setIsRecoveringStaleSession(true);
    invalidateAuthOperations();
    try {
      if (wallet) {
        await disconnect(wallet);
      }
    } catch (err) {
      console.warn('⚠️ [AUTH] Wallet disconnect failed during stale-session recovery:', err);
    }
    await clearAuthStorage();
    resetAuthState();
  }, [clearAuthStorage, disconnect, invalidateAuthOperations, resetAuthState, wallet]);

  // Keep auth state stable across transient account disconnects/reconnects.
  // We only clear auth state on explicit logout().
  useEffect(() => {
    const currentAddress = normalizeWalletAddress(account?.address);

    if (!currentAddress) {
      if (lastAccountAddressRef.current) {
        console.log('⏳ [AUTH] Account temporarily unavailable, preserving session');
      }
      // Do not clear userHash/session here; user requested reset only on sign-out.
      lastAccountAddressRef.current = null;
      return;
    }

    if (!lastAccountAddressRef.current) {
      console.log('✅ [AUTH] Account available');
    }
    lastAccountAddressRef.current = currentAddress;
  }, [account?.address]);

  const hasWalletSigningCapability = hasWalletSigner(account);
  const hasAutoConnectAttemptFinished =
    walletAutoConnect.isSuccess || walletAutoConnect.isError || walletAutoConnectTimedOut;
  const walletBootstrapState = getWalletBootstrapState({
    hasHydratedSession,
    hasRestoredAuthenticatedSession,
    hasWalletSigner: hasWalletSigningCapability,
    hasAutoConnectAttemptFinished,
    isAutoConnectInProgress: isThirdwebAutoConnecting,
    isRecoveringStaleSession,
  });
  const { hasResolvedWalletBootstrap, isWalletAutoConnecting, shouldRecoverStaleSession } =
    walletBootstrapState;
  const hasResolvedAuth = hasHydratedSession && hasResolvedWalletBootstrap;

  useEffect(() => {
    if (!shouldRecoverStaleSession) {
      return;
    }

    recoverFromStaleSession().catch((err) => {
      console.error('❌ [AUTH] Failed to recover from stale session:', err);
    });
  }, [recoverFromStaleSession, shouldRecoverStaleSession]);

  // Hydrate user hash from storage so returning users can skip the signature round-trip
  useEffect(() => {
    const normalizedWalletAddress = normalizeWalletAddress(account?.address);
    const operationEpoch = authOperationEpochRef.current;
    if (
      !normalizedWalletAddress ||
      userHash ||
      userHashCacheByWalletRef.current.has(normalizedWalletAddress) ||
      userHashRequestByWalletRef.current.has(normalizedWalletAddress) ||
      authConfigMissingRef.current
    ) {
      return;
    }

    loadCachedUserHash(normalizedWalletAddress).then((cachedHash) => {
      if (isStaleAuthOperation(operationEpoch)) {
        return;
      }
      if (cachedHash && isValidUserHash(cachedHash)) {
        console.log('⚡️ [AUTH] Loaded cached user hash for wallet, skipping signature request');
        userHashCacheByWalletRef.current.set(normalizedWalletAddress, cachedHash);
        setUserHash(cachedHash);
      }
    });
  }, [account?.address, isStaleAuthOperation, userHash]);

  const requestUserHash = useCallback(async (): Promise<string | null> => {
    if (!account || authConfigMissingRef.current) return null;
    const resolvedWalletAddress = account.address?.trim();
    const normalizedWalletAddress = normalizeWalletAddress(resolvedWalletAddress);
    const operationEpoch = authOperationEpochRef.current;

    if (!resolvedWalletAddress || !normalizedWalletAddress) {
      console.error('❌ [AUTH] Wallet address not available for user hash request');
      return null;
    }

    const cachedHash = userHashCacheByWalletRef.current.get(normalizedWalletAddress);
    if (cachedHash) {
      if (!userHash && !isStaleAuthOperation(operationEpoch)) {
        setUserHash(cachedHash);
      }
      return cachedHash;
    }

    const existingRequest = userHashRequestByWalletRef.current.get(normalizedWalletAddress);
    if (existingRequest) {
      return existingRequest;
    }

    const requestPromise = (async () => {
      if (!TEE_ENCLAVE_URL) {
        authConfigMissingRef.current = true;
        if (!isStaleAuthOperation(operationEpoch)) {
          setError('App auth configuration missing. Please update and try again.');
        }
        console.error('❌ [AUTH] Missing EXPO_PUBLIC_TEE_ENCLAVE_URL - cannot request user hash');
        return null;
      }

      if (!isStaleAuthOperation(operationEpoch)) {
        setIsLoading(true);
        setError(null);
      }
      const retryDelaysMs = [0, 500, 1500];
      let lastError: Error | null = null;

      try {
        // Create unique TEE auth message for signing
        const userHashMessage = buildAuthMessage('user_hash');
        console.log('🔑 [AUTH] Requesting wallet signature for user hash...');

        // Request wallet signature (EIP-191 compliant)
        // Thirdweb's signMessage automatically adds the EIP-191 prefix:
        // "\x19Ethereum Signed Message:\n" + len(message) + message
        // This ensures the signature cannot be used as a valid transaction
        const signature = await account.signMessage({ message: userHashMessage });
        console.log('✅ [AUTH] Wallet signature obtained');

        const newlyCachedHash = userHashCacheByWalletRef.current.get(normalizedWalletAddress);
        if (newlyCachedHash) {
          console.log('⚡️ [AUTH] User hash cached during signature, skipping /user-hash');
          return newlyCachedHash;
        }

        // Exchange signature for user hash from backend.
        const baseUrl = buildTeeEnclaveUrl('/user-hash');
        if (!baseUrl) {
          console.error('❌ [AUTH] TEE enclave URL not configured');
          console.error('Please set EXPO_PUBLIC_TEE_ENCLAVE_URL in your .env file');
          return null;
        }

        const requestUrl = new URL(baseUrl);
        attachWalletQueryAuth(requestUrl, resolvedWalletAddress, userHashMessage, signature);
        console.log('🌐 [AUTH] User-hash endpoint:', `${requestUrl.origin}${requestUrl.pathname}`);

        for (let i = 0; i < retryDelaysMs.length; i += 1) {
          const delay = retryDelaysMs[i];
          if (delay) {
            await sleep(delay);
          }

          try {
            console.log('🔄 [AUTH] Requesting user-hash attempt', i + 1, 'of', retryDelaysMs.length);
            const res = await fetch(requestUrl.toString(), {
              method: 'GET',
              headers: {
                ...(buildWalletAuthHeaders(
                  account.address,
                  userHashMessage,
                  signature
                ) as Record<string, string>),
                'Accept': 'application/json',
                'User-Agent': 'PryvApp/1.0',
              },
            });

            console.log('📤 [AUTH] Request completed');
            console.log('📤 [AUTH] Status:', res.status, res.statusText);

            const responseText = await res.text();

            if (!res.ok) {
              const transient = res.status === 429 || res.status >= 500;
              const errorMessage = `Backend returned status ${res.status}`;
              console.error('❌ [AUTH] Failed to get user hash:', { status: res.status });
              console.error(
                '❌ [AUTH] user-hash response (truncated):',
                responseText.slice(0, 240)
              );

              if (transient) {
                lastError = new Error(errorMessage);
                continue;
              }
              throw new Error(errorMessage);
            }

            let data;
            try {
              data = JSON.parse(responseText);
            } catch (parseError) {
              console.error('❌ [AUTH] Backend returned non-JSON response');
              throw new Error(`Backend error (${res.status}): ${responseText.substring(0, 200)}`);
            }

            const responseUserHash =
              typeof data?.userHash === 'string'
                ? data.userHash
                : typeof data?.user_hash === 'string'
                  ? data.user_hash
                  : typeof data?.userId === 'string'
                    ? data.userId
                    : null;

            if (!responseUserHash) {
              throw new Error('Backend response missing userHash');
            }

            // Validate the user hash format
            if (!isValidUserHash(responseUserHash)) {
              console.error('❌ [AUTH] Invalid user hash format received from server');
              throw new Error('Invalid user hash format - must be 64 hex characters');
            }

            console.log('✅ [AUTH] User hash retrieved successfully');
            return responseUserHash;
          } catch (err: any) {
            console.error(
              '❌ [AUTH] user-hash request attempt failed:',
              err?.name || 'Error',
              err?.message || String(err)
            );
            lastError = err instanceof Error ? err : new Error('Failed to obtain user hash');
          }
        }

        throw lastError || new Error('Failed to obtain user hash');
      } catch (error: any) {
        console.error('❌ [AUTH] Error getting user hash:', error);

        let errorMessage = 'Failed to connect to server';

        // Provide helpful error messages based on error type
        if (error.message?.includes('Network request failed')) {
          console.error('❌ [AUTH] NETWORK ERROR - Cannot reach backend server');
          errorMessage = 'Cannot reach server. Please check your internet connection.';
        } else if (error.message?.includes('Backend error')) {
          console.error('❌ [AUTH] BACKEND ERROR - The server returned an error');
          errorMessage = 'Server error. Please try again later.';
        } else if (error.message?.includes('non-JSON')) {
          console.error('❌ [AUTH] BACKEND ERROR - Server returned HTML instead of JSON');
          errorMessage = 'Server configuration error.';
        }

        if (!isStaleAuthOperation(operationEpoch)) {
          setError(errorMessage);
        }
        return null;
      } finally {
        if (!isStaleAuthOperation(operationEpoch)) {
          setIsLoading(false);
        }
      }
    })()
      .then(async (hash) => {
        if (isStaleAuthOperation(operationEpoch)) {
          console.log('⏭️ [AUTH] Ignoring stale user hash result after auth reset');
          return null;
        }
        if (hash) {
          userHashCacheByWalletRef.current.set(normalizedWalletAddress, hash);
          await persistAuthenticatedSession(resolvedWalletAddress, hash);
          if (isStaleAuthOperation(operationEpoch)) {
            console.log('⏭️ [AUTH] Ignoring hydrated user hash after auth reset');
            return null;
          }
          setUserHash(hash);
        }
        return hash;
      })
      .finally(() => {
        userHashRequestByWalletRef.current.delete(normalizedWalletAddress);
      });

    userHashRequestByWalletRef.current.set(normalizedWalletAddress, requestPromise);
    return requestPromise;
  }, [account, isStaleAuthOperation, sleep, userHash]);

  // Generate user hash from wallet signature
  useEffect(() => {
    const normalizedWalletAddress = normalizeWalletAddress(account?.address);
    if (
      !account ||
      !normalizedWalletAddress ||
      userHash ||
      userHashCacheByWalletRef.current.has(normalizedWalletAddress) ||
      userHashRequestByWalletRef.current.has(normalizedWalletAddress) ||
      authConfigMissingRef.current
    )
      return;
    requestUserHash().catch((err) => {
      console.error('❌ [AUTH] Unhandled user hash error:', err);
    });
  }, [account, requestUserHash, userHash]);

  // Fetch user data using user hash
  const fetchUser = useCallback(async (options?: { force?: boolean }) => {
    if (userHash == null) return;
    if (!account) {
      // Account may be temporarily unavailable during provider hydration.
      return;
    }

    const force = options?.force === true;

    // Validate user hash before making request
    if (!isValidUserHash(userHash)) {
      console.error('❌ [AUTH] Invalid user hash format, cannot fetch user');
      return;
    }

    if (!force && hasFetchedUserRef.current) {
      console.log('ℹ️  [AUTH] User data already fetched this session, skipping');
      return;
    }

    if (userFetchRequestRef.current) {
      console.log('ℹ️  [AUTH] User fetch already in progress, reusing promise');
      return userFetchRequestRef.current;
    }

    const retryDelaysMs = [0, 800, 2000];
    let lastError: Error | null = null;
    const resolvedWalletAddress = account?.address?.trim();
    if (!resolvedWalletAddress) {
      console.error('❌ [AUTH] Wallet address not available for user fetch');
      setError('Wallet address not available');
      return;
    }

    let authMessage: string;
    let signature: string;
    try {
      authMessage = buildAuthMessage('user_read');
      signature = await account.signMessage({ message: authMessage });
    } catch (err: any) {
      console.error('❌ [AUTH] Failed to sign user auth message:', err);
      setError(err?.message || 'Failed to sign auth message');
      return;
    }

    const requestPromise = (async () => {
      setIsLoading(true);

      try {
        // CRITICAL: Use userHash parameter, not userId!
        const baseUrl = buildTeeEnclaveUrl(`/user?userHash=${encodeURIComponent(userHash)}`);
        if (!baseUrl) {
          console.error('❌ [AUTH] TEE enclave URL not configured for user fetch');
          return;
        }

        const requestUrl = new URL(baseUrl);
        attachWalletQueryAuth(requestUrl, resolvedWalletAddress, authMessage, signature);
        console.log('🌐 [AUTH] User endpoint:', `${requestUrl.origin}${requestUrl.pathname}`);

        for (let i = 0; i < retryDelaysMs.length; i += 1) {
          const delay = retryDelaysMs[i];
          if (delay) {
            await sleep(delay);
          }

          try {
            console.log('🔄 [AUTH] Requesting user profile attempt', i + 1, 'of', retryDelaysMs.length);
            const res = await fetch(requestUrl.toString(), {
              method: 'GET',
              headers: {
                ...(buildWalletAuthHeaders(
                  resolvedWalletAddress,
                  authMessage,
                  signature
                ) as Record<string, string>),
                'Content-Type': 'application/json',
              },
            });

            console.log('📡 [AUTH] User endpoint response status:', res.status, res.statusText);

            // Get response as text first to handle non-JSON responses
            const responseText = await res.text();

            if (!res.ok) {
              const transient = res.status === 429 || res.status >= 500;
              const errorMessage = `Failed to fetch user (${res.status})`;
              console.error('❌ [AUTH] User endpoint error:', { status: res.status });
              console.error(
                '❌ [AUTH] user response (truncated):',
                responseText.slice(0, 240)
              );

              if (transient) {
                lastError = new Error(errorMessage);
                continue;
              }
              throw new Error(errorMessage);
            }

            // Try to parse as JSON
            let data;
            try {
              data = JSON.parse(responseText);
            } catch (parseError) {
              console.error('❌ [AUTH] User endpoint returned non-JSON response');
              console.error('❌ [AUTH] Status:', res.status);
              throw new Error('User endpoint returned non-JSON response');
            }

            if (data.user) {
              const normalizedUser: User = {
                ...data.user,
                walletAddress:
                  data.user.walletAddress ||
                  data.user.wallet_address ||
                  account?.address ||
                  '',
              };
              console.log('✅ [AUTH] User data loaded');
              setUser(normalizedUser);
              hasFetchedUserRef.current = true;
              setError(null);
            } else {
              throw new Error('User payload missing in response');
            }
            return;
          } catch (err: any) {
            console.error(
              '❌ [AUTH] user request attempt failed:',
              err?.name || 'Error',
              err?.message || String(err)
            );
            lastError = err instanceof Error ? err : new Error('Failed to fetch user');
          }
        }

        if (lastError) {
          throw lastError;
        }
      } catch (error: any) {
        console.error('❌ [AUTH] Error fetching user:', error);
        console.error('❌ [AUTH] Error details:', {
          name: error.name,
          message: error.message,
          cause: error.cause,
        });

        // Provide helpful error messages
        if (error.message?.includes('Network request failed')) {
          console.error('❌ [AUTH] NETWORK ERROR - Cannot reach backend server');
          console.error('Please ensure backend server is running and accessible');
        } else if (error.message?.includes('Backend error')) {
          console.error('❌ [AUTH] BACKEND ERROR - The server returned an error');
          console.error('Please check the backend server logs for details');
        }

        setUser(null);
        setError(error.message || 'Failed to fetch user');
        throw error;
      } finally {
        setIsLoading(false);
      }
    })().finally(() => {
      userFetchRequestRef.current = null;
    });

    userFetchRequestRef.current = requestPromise;
    return requestPromise;
  }, [account, sleep, userHash]);

  useEffect(() => {
    fetchUser().catch((err) => {
      console.error('❌ [AUTH] Failed to fetch user on hash update:', err);
    });
  }, [userHash, fetchUser]);

  // Persist wallet address in AsyncStorage and clear password verification on logout
  useEffect(() => {
    if (account?.address) {
      AsyncStorage.setItem('walletAddress', account.address);
    }
  }, [account?.address]);

  const walletAddressDisplayString = account?.address
    ? `${account.address.slice(0, 6)}...${account.address.slice(-4)}`
    : '';
  const hasValidUserHash = typeof userHash === 'string' && isValidUserHash(userHash);
  const isAuthenticated = Boolean(hasValidUserHash);
  const canSignAuthenticatedRequests = Boolean(
    hasHydratedSession &&
      hasValidUserHash &&
      hasWalletSigningCapability
  );

  const refreshUser = useCallback(async () => {
    setError(null);
    await fetchUser({ force: true });
  }, [fetchUser]);

  const value: AccountContextValue = {
    account,
    wallet,
    user,
    userHash,
    hasResolvedAuth,
    hasResolvedWalletBootstrap,
    isAuthenticated,
    isWalletAutoConnecting,
    canSignAuthenticatedRequests,
    isLoading: isLoading || !hasHydratedSession || isWalletAutoConnecting,
    error: error,
    walletAddressDisplayString,
    refreshUser,
    logout,
  };

  // Log authentication state changes
  useEffect(() => {
    const snapshot = {
      hasAccount: !!account,
      hasUserHash: !!userHash,
      userHashLength: userHash?.length || 0,
      hasResolvedAuth,
      hasResolvedWalletBootstrap,
      isWalletAutoConnecting,
      isAuthenticated,
    };
    const nextKey = JSON.stringify(snapshot);
    if (lastAuthStateLogKeyRef.current === nextKey) {
      return;
    }
    lastAuthStateLogKeyRef.current = nextKey;
    console.log('🔐 [AUTH] Authentication state:', snapshot);
  }, [
    account,
    hasResolvedAuth,
    hasResolvedWalletBootstrap,
    isAuthenticated,
    isWalletAutoConnecting,
    userHash,
  ]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) {
    throw new Error('useAccount must be used within AccountProvider');
  }
  return context;
}
