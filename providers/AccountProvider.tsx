/**
 * Account Provider
 * Manages wallet authentication and user data
 * 
 * EIP-191 Authentication Flow:
 * ============================
 * This provider implements secure wallet-based authentication using EIP-191 signed messages.
 * 
 * Frontend (this file):
 * 1. Creates a unique message with UUID: "Retrieve My User Hash. UUID: {uuid}"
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

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { useActiveAccount, useActiveWallet } from 'thirdweb/react';
import type { Account, Wallet } from 'thirdweb/wallets';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildTeeEnclaveUrl } from '@/constants/api';
import { generateUuid, isValidUserHash, debugUserHash } from '@/utils/api';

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
  refreshUser: () => Promise<void>;
}

const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const account = useActiveAccount();
  const wallet = useActiveWallet();
  const [userHash, setUserHash] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Clear user data when account changes or disconnects
  useEffect(() => {
    if (!account) {
      console.log('🔄 [AUTH] Account disconnected, clearing user data');
      setUserHash(null);
      setUser(null);
      return;
    }
    
    // If account changed (different address), clear previous user data
    if (userHash && user && user.walletAddress !== account.address) {
      console.log('🔄 [AUTH] Account changed, clearing previous user data');
      setUserHash(null);
      setUser(null);
    }
  }, [account?.address]);

  // Generate user hash from wallet signature
  useEffect(() => {
    if (account == null || userHash) return;

    const getUserHash = async () => {
      setIsLoading(true);
      try {
        // Create unique message for signing
        const userHashMessage = `Retrieve My User Hash. UUID: ${generateUuid()}`;
        console.log('🔑 [AUTH] Requesting wallet signature for user hash...');
        console.log('🔑 [AUTH] Message to sign:', userHashMessage);

        // Request wallet signature (EIP-191 compliant)
        // Thirdweb's signMessage automatically adds the EIP-191 prefix:
        // "\x19Ethereum Signed Message:\n" + len(message) + message
        // This ensures the signature cannot be used as a valid transaction
        const signature = await account.signMessage({ message: userHashMessage });
        console.log('✅ [AUTH] Wallet signature obtained (EIP-191 format)');
        console.log('✅ [AUTH] Signature (full):', signature);

        // Log complete payload being sent to backend
        console.log('📦 [AUTH] Complete payload for /user-hash:');
        console.log('  ├─ walletAddress:', account.address);
        console.log('  ├─ message (original):', userHashMessage);
        console.log('  ├─ message (URL encoded):', encodeURIComponent(userHashMessage));
        console.log('  ├─ signature:', signature);
        console.log('  └─ signature length:', signature.length, 'chars');

        // Exchange signature for user hash from backend
        const url = buildTeeEnclaveUrl(
          `/user-hash?walletAddress=${account.address}&message=${encodeURIComponent(
            userHashMessage
          )}&signature=${signature}`
        );
        
        console.log('🌐 [AUTH] Full request URL:', url);

        if (!url) {
          console.error('❌ [AUTH] TEE enclave URL not configured');
          console.error('Please set EXPO_PUBLIC_TEE_ENCLAVE_URL in your .env file');
          return;
        }
        
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        });

        console.log('📡 [AUTH] Response status:', res.status, res.statusText);
        
        // Get response as text first to handle non-JSON responses
        const responseText = await res.text();
        
        // Try to parse as JSON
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
        
        if (res.ok && data.userHash) {
          // Validate the user hash format
          if (!isValidUserHash(data.userHash)) {
            console.error('❌ [AUTH] Invalid user hash format received from server');
            debugUserHash(data.userHash);
            throw new Error('Invalid user hash format - must be 64 hex characters');
          }
          
          console.log('✅ [AUTH] User hash retrieved successfully:', data.userHash);
          debugUserHash(data.userHash);
          setUserHash(data.userHash);
        } else {
          console.error('❌ [AUTH] Failed to get user hash:', data);
          throw new Error(data.error || data.message || `Backend returned status ${res.status}`);
        }
      } catch (error: any) {
        console.error('❌ [AUTH] Error getting user hash:', error);
        console.error('❌ [AUTH] Error details:', {
          name: error.name,
          message: error.message,
          cause: error.cause,
        });
        
        // Provide helpful error messages based on error type
        if (error.message?.includes('Network request failed')) {
          console.error('❌ [AUTH] NETWORK ERROR - Cannot reach backend server');
          console.error('Please ensure:');
          console.error('1. Backend server is running');
          console.error('2. EXPO_PUBLIC_TEE_ENCLAVE_URL is correct in .env');
          console.error('3. Your device/emulator can reach the server URL');
        } else if (error.message?.includes('Backend error')) {
          console.error('❌ [AUTH] BACKEND ERROR - The server returned an error');
          console.error('Please check the backend server logs for details');
        } else if (error.message?.includes('non-JSON')) {
          console.error('❌ [AUTH] BACKEND ERROR - Server returned HTML instead of JSON');
          console.error('This usually means the backend encountered an error');
          console.error('Check the backend server logs for the actual error');
        }
      } finally {
        setIsLoading(false);
      }
    };

    getUserHash();
  }, [account, userHash]);

  // Fetch user data using user hash
  const fetchUser = async () => {
    if (userHash == null) return;

    // Validate user hash before making request
    if (!isValidUserHash(userHash)) {
      console.error('❌ [AUTH] Invalid user hash format, cannot fetch user');
      debugUserHash(userHash);
      return;
    }

    try {
      console.log('👤 [AUTH] Fetching user data with hashed ID:', userHash);
      // CRITICAL: Use userHash parameter, not userId!
      const url = buildTeeEnclaveUrl(`/user?userHash=${userHash}`);
      if (!url) {
        console.error('❌ [AUTH] TEE enclave URL not configured for user fetch');
        return;
      }

      console.log('🌐 [AUTH] Fetching from URL:', url);

      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      
      console.log('📡 [AUTH] User endpoint response status:', res.status, res.statusText);
      
      // Get response as text first to handle non-JSON responses
      const responseText = await res.text();
      
      // Try to parse as JSON
      let data;
      try {
        data = JSON.parse(responseText);
      } catch (parseError) {
        console.error('❌ [AUTH] User endpoint returned non-JSON response');
        console.error('❌ [AUTH] Status:', res.status);
        console.error('❌ [AUTH] Response body:', responseText.substring(0, 500));
        
        if (res.status === 404) {
          console.warn('⚠️  [AUTH] User not found - this may be a new user');
          console.warn('⚠️  [AUTH] Backend should create user on first login');
        } else if (res.status >= 500) {
          console.error('❌ [AUTH] BACKEND ERROR - Server returned error page');
          console.error('Check the backend server logs for details');
        }
        
        throw new Error(`Backend error (${res.status}): ${responseText.substring(0, 200)}`);
      }
      
      console.log('👤 [AUTH] User data response:', { 
        status: res.status, 
        hasUser: !!data.user,
        data: data 
      });
      
      if (res.ok && data.user) {
        console.log('✅ [AUTH] User data loaded:', data.user);
        setUser(data.user);
      } else if (res.status === 404) {
        console.warn('⚠️  [AUTH] User not found in database');
        console.warn('⚠️  [AUTH] This is normal for first-time users');
        console.warn('⚠️  [AUTH] Backend should create user automatically');
      } else {
        console.error('❌ [AUTH] Failed to fetch user data:', data);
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
    }
  };

  useEffect(() => {
    fetchUser();
  }, [userHash]);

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

  const value: AccountContextValue = {
    account,
    wallet,
    user,
    userHash,
    isAuthenticated: !!account && !!userHash,
    isLoading,
    walletAddressDisplayString,
    refreshUser: fetchUser,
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

