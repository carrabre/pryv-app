/**
 * Subscription Provider
 * Global subscription state management with automatic prefetching
 * Fetches subscription data at app level so it's ready before user navigates to settings
 */

import React, { createContext, useContext, ReactNode } from 'react';
import { useSubscription, UseSubscriptionReturn } from '@/hooks/useSubscription';
import { useAccount } from '@/providers/AccountProvider';

type SubscriptionContextValue = UseSubscriptionReturn;

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { account, userHash } = useAccount();
  
  // Fetch subscription data at app level - always enabled when authenticated
  const isAuthenticated = Boolean(account && userHash);

  React.useEffect(() => {
    console.log('🚀 [SUBSCRIPTION PROVIDER] Mounted', {
      hasAccount: Boolean(account),
      hasUserHash: Boolean(userHash),
      isAuthenticated,
    });
  }, [account, userHash, isAuthenticated]);

  const subscriptionData = useSubscription({
    walletAddress: account?.address,
    signMessage: account ? (message: string) => account.signMessage({ message }) : undefined,
    userId: userHash || undefined,
    enabled: isAuthenticated, // Avoid IAP noise until the user is fully authenticated
  });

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

