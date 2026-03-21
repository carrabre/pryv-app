/**
 * Subscription Provider
 * Global subscription state management with automatic prefetching
 * Fetches subscription data at app level so it's ready before user navigates to settings
 */

import React, { createContext, useContext, ReactNode, useCallback, useEffect, useRef } from 'react';
import { useSubscription, UseSubscriptionReturn } from '@/hooks/useSubscription';
import { useAccount } from '@/providers/AccountProvider';

type SubscriptionContextValue = UseSubscriptionReturn;

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { account, userHash, hasResolvedAuth, canSignAuthenticatedRequests } = useAccount();
  
  // Fetch subscription data once auth is resolved and wallet signing is ready.
  const isAuthenticated = Boolean(userHash);
  const canCheckSubscription = hasResolvedAuth && canSignAuthenticatedRequests;
  const shouldDeferSubscriptionState =
    hasResolvedAuth && isAuthenticated && !canSignAuthenticatedRequests;

  useEffect(() => {
    console.log('🚀 [SUBSCRIPTION PROVIDER] Mounted');
  }, []);

  const lastAuthKeyRef = useRef<string>('');
  useEffect(() => {
    const nextKey = [
      String(Boolean(account)),
      String(Boolean(userHash)),
      String(isAuthenticated),
    ].join('|');
    if (lastAuthKeyRef.current === nextKey) {
      return;
    }
    lastAuthKeyRef.current = nextKey;
    console.log('🚀 [SUBSCRIPTION PROVIDER] Auth state', {
      hasResolvedAuth,
      hasAccount: Boolean(account),
      hasUserHash: Boolean(userHash),
      isAuthenticated,
      canCheckSubscription,
    });
  }, [account, canCheckSubscription, hasResolvedAuth, isAuthenticated, userHash]);

  const signSubscriptionMessage = useCallback(
    (message: string) => {
      if (!account) {
        throw new Error('Wallet not connected');
      }
      return account.signMessage({ message });
    },
    [account]
  );

  const rawSubscriptionData = useSubscription({
    walletAddress: account?.address,
    signMessage: account ? signSubscriptionMessage : undefined,
    userId: userHash || undefined,
    enabled: canCheckSubscription, // Skip checks until wallet signing prerequisites exist
  });

  const subscriptionData = shouldDeferSubscriptionState
    ? {
        ...rawSubscriptionData,
        checking: true,
        isLoading: true,
      }
    : rawSubscriptionData;

  return (
    <SubscriptionContext.Provider value={subscriptionData}>
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscriptionContext() {
  const context = useContext(SubscriptionContext);
  if (!context) {
    throw new Error('useSubscriptionContext must be used within SubscriptionProvider');
  }
  return context;
}
