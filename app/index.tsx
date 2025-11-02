/**
 * Index Screen
 * Redirects to appropriate screen based on auth state
 */

import { Redirect } from 'expo-router';

export default function Index() {
  return <Redirect href="/login" />;
}

