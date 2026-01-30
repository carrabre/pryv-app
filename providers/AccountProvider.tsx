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
import { useActiveAccount, useActiveWallet, useDisconnect } from 'thirdweb/react';
import type { Account, Wallet } from 'thirdweb/wallets';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildTeeEnclaveUrl } from '@/constants/api';
import { TEE_ENCLAVE_URL } from '@/constants/api';
import { buildAuthMessage, isValidUserHash, debugUserHash } from '@/utils/api';

const USER_HASH_STORAGE_KEY_PREFIX = 'pryv_user_hash_';

const getUserHashStorageKey = (address?: string) =>
  address ? `${USER_HASH_STORAGE_KEY_PREFIX}${address.toLowerCase()}` : '';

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
  isAuthenticated: boolean;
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
  const [error, setError] = useState<string | null>(null);
  const userHashCacheRef = useRef<string | null>(null);
  const userHashRequestRef = useRef<Promise<string | null> | null>(null);
  const userFetchRequestRef = useRef<Promise<void> | null>(null);
  const hasFetchedUserRef = useRef(false);
  const authConfigMissingRef = useRef(false);

  const sleep = useCallback((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)), []);

  useEffect(() => {
    console.log('🚀 [AUTH] AccountProvider mounted');
    console.log('🚀 [AUTH] Config snapshot', {
      hasTeeUrl: Boolean(TEE_ENCLAVE_URL),
      teeUrlPreview: TEE_ENCLAVE_URL ? TEE_ENCLAVE_URL.slice(0, 40) : 'unset',
    });
  }, []);

  const resetAuthState = useCallback(() => {
    setUserHash(null);
    setUser(null);
    setIsLoading(false);
    setError(null);
    userHashCacheRef.current = null;
    userHashRequestRef.current = null;
    userFetchRequestRef.current = null;
    hasFetchedUserRef.current = false;
  }, []);

  const clearAuthStorage = useCallback(async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const keysToRemove = keys.filter(
        (key) =>
          key.startsWith(USER_HASH_STORAGE_KEY_PREFIX) ||
          key.startsWith('pryv_password_verified_') ||
          key === 'walletAddress'
      );
      if (keysToRemove.length) {
        await AsyncStorage.multiRemove(keysToRemove);
      }
    } catch (err) {
      console.warn('⚠️ [AUTH] Failed to clear auth storage:', err);
    }
  }, []);

  const logout = useCallback(async () => {
    console.log('🔒 [AUTH] Logging out');
    authConfigMissingRef.current = false;
    try {
      if (wallet) {
        await disconnect(wallet);
      } else {
        await disconnect();
      }
    } catch (err) {
      console.warn('⚠️ [AUTH] Wallet disconnect failed:', err);
    }
    await clearAuthStorage();
    resetAuthState();
  }, [clearAuthStorage, disconnect, resetAuthState, wallet]);

  // Clear user data when account changes or disconnects
  useEffect(() => {
    if (!account) {
      console.log('🔄 [AUTH] Account disconnected, clearing user data');
      resetAuthState();
      return;
    }

    // If account changed (different address), clear previous user data
    if (userHash && user && user.walletAddress && user.walletAddress !== account.address) {
      console.log('🔄 [AUTH] Account changed, clearing previous user data');
      resetAuthState();
    }
  }, [account?.address, resetAuthState, user, userHash]);

  // Hydrate user hash from storage so returning users can skip the signature round-trip
  useEffect(() => {
    if (
      !account?.address ||
      userHash ||
      userHashCacheRef.current ||
      userHashRequestRef.current ||
      authConfigMissingRef.current
    ) {
      return;
    }

    loadCachedUserHash(account.address).then((cachedHash) => {
      if (cachedHash) {
        console.log('⚡️ [AUTH] Loaded cached user hash for wallet, skipping signature request');
        userHashCacheRef.current = cachedHash;
        setUserHash(cachedHash);
      }
    });
  }, [account?.address, userHash]);

  const requestUserHash = useCallback(async (): Promise<string | null> => {
    if (!account || authConfigMissingRef.current) return null;
    if (userHashCacheRef.current) {
      if (!userHash) {
        setUserHash(userHashCacheRef.current);
      }
      return userHashCacheRef.current;
    }
    if (userHashRequestRef.current) {
      return userHashRequestRef.current;
    }

    const requestPromise = (async () => {
      if (!TEE_ENCLAVE_URL) {
        authConfigMissingRef.current = true;
        setError('App auth configuration missing. Please update and try again.');
        console.error('❌ [AUTH] Missing EXPO_PUBLIC_TEE_ENCLAVE_URL - cannot request user hash');
        return null;
      }

      setIsLoading(true);
      setError(null);
      const retryDelaysMs = [0, 500, 1500];
      let lastError: Error | null = null;

      try {
        // Create unique TEE auth message for signing
        const userHashMessage = buildAuthMessage('user_hash');
        console.log('🔑 [AUTH] Requesting wallet signature for user hash...');
        console.log('🔑 [AUTH] Message to sign:', userHashMessage);

        // Request wallet signature (EIP-191 compliant)
        // Thirdweb's signMessage automatically adds the EIP-191 prefix:
        // "\x19Ethereum Signed Message:\n" + len(message) + message
        // This ensures the signature cannot be used as a valid transaction
        const signature = await account.signMessage({ message: userHashMessage });
        console.log('✅ [AUTH] Wallet signature obtained (EIP-191 format)');
        console.log('✅ [AUTH] Signature (full):', signature);

        if (userHashCacheRef.current) {
          console.log('⚡️ [AUTH] User hash cached during signature, skipping /user-hash');
          return userHashCacheRef.current;
        }

        // Log complete payload being sent to backend
        console.log('📦 [AUTH] Complete payload for /user-hash:');
        console.log('  ├─ walletAddress:', account.address);
        console.log('  ├─ message (original):', userHashMessage);
        console.log('  ├─ message (URL encoded):', encodeURIComponent(userHashMessage));
        console.log('  ├─ signature:', signature);
        console.log('  └─ signature length:', signature.length, 'chars');

        // Exchange signature for user hash from backend
        // NOTE: The /user-hash endpoint requires ALL parameters as query params
        // It does NOT support header-based authentication (returns "Missing or invalid parameters")
        const baseUrl = buildTeeEnclaveUrl('/user-hash');
        if (!baseUrl) {
          console.error('❌ [AUTH] TEE enclave URL not configured');
          console.error('Please set EXPO_PUBLIC_TEE_ENCLAVE_URL in your .env file');
          return null;
        }

        const urlWithParams = new URL(baseUrl);
        urlWithParams.searchParams.set('walletAddress', account.address);
        urlWithParams.searchParams.set('message', userHashMessage);
        urlWithParams.searchParams.set('signature', signature);
        const url = urlWithParams.toString();

        console.log('🌐 [AUTH] Full request URL:', url);
        console.log('🔍 [AUTH] DEBUG - Can test this exact request with:');
        console.log(`curl "${url}"`);
        console.log('🔍 [AUTH] OR use the test script:');
        console.log(
          `WALLET="${account.address}" MESSAGE="${userHashMessage}" SIGNATURE="${signature}" ./test_user_hash.sh`
        );

        console.log('🚀 [AUTH] Making fetch request...');
        console.log('🚀 [AUTH] URL length:', url.length, 'chars');

        for (const delay of retryDelaysMs) {
          if (delay) {
            await sleep(delay);
          }

          try {
            const res = await fetch(url, {
              method: 'GET',
              headers: {
                'Accept': 'application/json',
                'User-Agent': 'PryvApp/1.0',
              },
            });

            console.log('📤 [AUTH] Request completed');
            console.log('📤 [AUTH] Status:', res.status, res.statusText);
            console.log('📤 [AUTH] Headers:', JSON.stringify(Object.fromEntries(res.headers.entries()), null, 2));

            const responseText = await res.text();

            if (!res.ok) {
              const transient = res.status === 429 || res.status >= 500;
              const errorMessage = `Backend returned status ${res.status}`;
              console.error('❌ [AUTH] Failed to get user hash:', {
                status: res.status,
                textPreview: responseText.substring(0, 200),
              });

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
              console.error('❌ [AUTH] Response body:', responseText.substring(0, 500));
              throw new Error(`Backend error (${res.status}): ${responseText.substring(0, 200)}`);
            }

            console.log('✅ [AUTH] Received hashed user ID from server:', {
              walletAddress: account.address,
              userHash: data.userHash,
              userHashLength: data.userHash?.length,
            });

            if (!data.userHash) {
              throw new Error('Backend response missing userHash');
            }

            // Validate the user hash format
            if (!isValidUserHash(data.userHash)) {
              console.error('❌ [AUTH] Invalid user hash format received from server');
              debugUserHash(data.userHash);
              throw new Error('Invalid user hash format - must be 64 hex characters');
            }

            console.log('✅ [AUTH] User hash retrieved successfully:', data.userHash);
            debugUserHash(data.userHash);
            return data.userHash as string;
          } catch (err: any) {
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

        setError(errorMessage);
        return null;
      } finally {
        setIsLoading(false);
      }
    })()
      .then((hash) => {
        if (hash) {
          userHashCacheRef.current = hash;
          setUserHash(hash);
          if (account?.address) {
            cacheUserHash(account.address, hash);
          }
        }
        return hash;
      })
      .finally(() => {
        userHashRequestRef.current = null;
      });

    userHashRequestRef.current = requestPromise;
    return requestPromise;
  }, [account, sleep, userHash]);

  // Generate user hash from wallet signature
  useEffect(() => {
    if (
      !account ||
      userHash ||
      userHashCacheRef.current ||
      userHashRequestRef.current ||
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

    const force = options?.force === true;

    // Validate user hash before making request
    if (!isValidUserHash(userHash)) {
      console.error('❌ [AUTH] Invalid user hash format, cannot fetch user');
      debugUserHash(userHash);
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
        console.log('👤 [AUTH] Fetching user data with hashed ID:', userHash);
        // CRITICAL: Use userHash parameter, not userId!
        const url = buildTeeEnclaveUrl(
          `/user?userHash=${userHash}` +
            `&walletAddress=${encodeURIComponent(resolvedWalletAddress)}` +
            `&message=${encodeURIComponent(authMessage)}` +
            `&signature=${encodeURIComponent(signature)}`
        );
        if (!url) {
          console.error('❌ [AUTH] TEE enclave URL not configured for user fetch');
          return;
        }

        console.log('🌐 [AUTH] Fetching from URL:', url);

        for (const delay of retryDelaysMs) {
          if (delay) {
            await sleep(delay);
          }

          try {
            const res = await fetch(url, {
              method: 'GET',
              headers: {
                'Content-Type': 'application/json',
              },
            });

            console.log('📡 [AUTH] User endpoint response status:', res.status, res.statusText);

            // Get response as text first to handle non-JSON responses
            const responseText = await res.text();

            if (!res.ok) {
              const transient = res.status === 429 || res.status >= 500;
              const errorMessage = `Failed to fetch user (${res.status})`;
              console.error('❌ [AUTH] User endpoint error:', {
                status: res.status,
                textPreview: responseText.substring(0, 200),
              });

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
              console.error('❌ [AUTH] Response body:', responseText.substring(0, 500));
              throw new Error('User endpoint returned non-JSON response');
            }

            console.log('👤 [AUTH] User data response:', {
              status: res.status,
              hasUser: !!data.user,
              data: data
            });

            if (data.user) {
              const normalizedUser: User = {
                ...data.user,
                walletAddress:
                  data.user.walletAddress ||
                  data.user.wallet_address ||
                  account?.address ||
                  '',
              };
              console.log('✅ [AUTH] User data loaded:', normalizedUser);
              setUser(normalizedUser);
              hasFetchedUserRef.current = true;
              setError(null);
            } else {
              throw new Error('User payload missing in response');
            }
            return;
          } catch (err: any) {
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
    } else {
      // User logged out - clear wallet address and password verification
      AsyncStorage.removeItem('walletAddress');

      // Clear all password verifications (in case user had multiple wallets)
      AsyncStorage.getAllKeys().then(keys => {
        const passwordKeys = keys.filter(key => key.startsWith('pryv_password_verified_'));
        if (passwordKeys.length > 0) {
          console.log('🔒 [AUTH] Clearing password verifications on logout:', passwordKeys.length);
          AsyncStorage.multiRemove(passwordKeys);
        }
      });
    }
  }, [account?.address]);

  const walletAddressDisplayString = account?.address
    ? `${account.address.slice(0, 6)}...${account.address.slice(-4)}`
    : '';

  const refreshUser = useCallback(async () => {
    setError(null);
    await fetchUser({ force: true });
  }, [fetchUser]);

  const value: AccountContextValue = {
    account,
    wallet,
    user,
    userHash,
    isAuthenticated: !!account && !!userHash,
    isLoading,
    error: error,
    walletAddressDisplayString,
    refreshUser,
    logout,
  };

  // Log authentication state changes
  useEffect(() => {
    console.log('🔐 [AUTH] Authentication state:', {
      hasAccount: !!account,
      hasUserHash: !!userHash,
      userHashLength: userHash?.length || 0,
      isAuthenticated: !!account && !!userHash,
    });
  }, [account, userHash]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) {
    throw new Error('useAccount must be used within AccountProvider');
  }
  return context;
}
