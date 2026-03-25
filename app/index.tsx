/**
 * Index Screen
 * Redirects to appropriate screen based on auth state
 */

import { Redirect } from 'expo-router';
import { LoadingScreen } from '@/components/LoadingScreen';
import { useAccount } from '@/providers/AccountProvider';

export default function Index() {
  const { hasResolvedAuth } = useAccount();

  if (!hasResolvedAuth) {
    return <LoadingScreen />;
  }

  return <Redirect href="/chat" />;
}
