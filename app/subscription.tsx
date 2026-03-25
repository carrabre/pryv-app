import { Redirect } from 'expo-router';

export default function SubscriptionRoute() {
  return <Redirect href={{ pathname: '/chat', params: { panel: 'subscription' } }} />;
}
