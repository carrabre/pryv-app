/**
 * Index Screen
 * Redirects to appropriate screen based on auth state
 */

import { Redirect } from 'expo-router';
import { LoadingScreen } from '@/components/LoadingScreen';
import { useAccount } from '@/providers/AccountProvider';

export default function Index() {
  const { hasResolvedAuth, isAuthenticated, isLoading } = useAccount();

  if (!hasResolvedAuth || isLoading) {
    return <LoadingScreen />;
  }

  return <Redirect href={isAuthenticated ? "/chat" : "/login"} />;
}

