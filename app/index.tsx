import { Redirect } from 'expo-router';

import { LoadingScreen } from '@/components/LoadingScreen';
import { useAccount } from '@/providers/AccountProvider';
import { HomeScreen } from '@/screens/HomeScreen';

export default function Index() {
  const { hasResolvedAuth, isAuthenticated } = useAccount();

  if (!hasResolvedAuth) {
    return <LoadingScreen />;
  }

  if (isAuthenticated) {
    return <Redirect href="/chat" />;
  }

  return <HomeScreen />;
}
