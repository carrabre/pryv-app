import { Clerk } from '@clerk/clerk-js/headless';
import { Platform } from 'react-native';
import { deleteSecret, loadSecret, saveSecret } from './secretStore';

const CLIENT_TOKEN = 'clerkClient';

const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();
if (!publishableKey) {
  throw new Error('Missing EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY - please add it to your .env file');
}

export const clerkPublishableKey: string = publishableKey;
export const clerk = new Clerk(clerkPublishableKey);

// Native apps have no cookies: Clerk's client token travels in the Authorization header instead and
// rests in the Keychain. These are the hooks @clerk/clerk-expo installs; that package also needs
// native modules this app does not ship.
if (Platform.OS !== 'web') {
  clerk.__unstable__onBeforeRequest(async (request) => {
    request.credentials = 'omit';
    request.url?.searchParams.append('_is_native', '1');
    const headers = request.headers as Headers;
    headers.set('authorization', (await loadSecret(CLIENT_TOKEN)) ?? '');
    headers.set('x-mobile', '1');
  });
  clerk.__unstable__onAfterResponse(async (_request, response) => {
    const token = response?.headers.get('authorization');
    if (token) await saveSecret(CLIENT_TOKEN, token);
  });
}

let loading: Promise<void> | null = null;

/** Loads the Clerk session once. A failure (offline, for example) can be retried. */
export function loadClerk(): Promise<void> {
  // Without rethrowOfflineNetworkErrors, Clerk reports an unreachable network as "signed out".
  loading ??= clerk.load({
    standardBrowser: Platform.OS === 'web',
    experimental: { rethrowOfflineNetworkErrors: true },
  }).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

const signOutListeners = new Set<() => void>();

/** Called on every sign-out, also when Clerk could not be reached. */
export function onSignOut(listener: () => void) {
  signOutListeners.add(listener);
  return () => void signOutListeners.delete(listener);
}

export async function signOutOfClerk() {
  try {
    await clerk.signOut();
  } catch {
    // Clerk is unreachable or failing: the session then ends at Clerk by itself, but not here.
  }
  await deleteSecret(CLIENT_TOKEN);
  signOutListeners.forEach((listener) => listener());
}
