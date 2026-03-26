import { Redirect } from 'expo-router';
import { useAccount } from '@/providers/AccountProvider';

export default function SubscriptionRoute() {
  const { isAuthenticated } = useAccount();

  if (!isAuthenticated) {
    return <Redirect href="/" />;
  }

  return <Redirect href={{ pathname: '/chat', params: { panel: 'subscription' } }} />;
}
