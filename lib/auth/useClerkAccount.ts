import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { clerk, loadClerk, onSignOut } from './clerk';
import { accountForUser, type PryvAccount } from './clerkAccount';

const LOAD_TIMEOUT_MS = 8000;
const RETRY_MS = 5000;

/** The signed-in account, whether the attempt to restore a session has finished, and whether it
 *  finished without an answer from Clerk (offline, for example). */
export function useClerkAccount(): { account: PryvAccount | undefined; hasFinishedLoading: boolean; isUnreachable?: boolean } {
  const [userId, setUserId] = useState<string | null>(null);
  const [hasFinishedLoading, setHasFinishedLoading] = useState(false);
  const [isUnreachable, setIsUnreachable] = useState(false);

  useEffect(() => {
    let active = true;
    const finish = () => {
      if (!active) return;
      setIsUnreachable(!clerk.loaded);
      setHasFinishedLoading(true);
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Clerk gives up after about 40 s without a network: then ask again, for as long as it takes.
    const load = (): Promise<void> => loadClerk().then(() => {
      if (active) setUserId(clerk.user?.id ?? null);
    }, () => {
      clearTimeout(retry);
      if (active) retry = setTimeout(() => void load(), RETRY_MS);
    });
    // null means signed out; undefined only that Clerk is between two states.
    const stopListening = clerk.addListener(({ user }) => {
      if (user !== undefined) setUserId(user?.id ?? null);
    });
    const stopSignOut = onSignOut(() => setUserId(null));
    const timeout = setTimeout(finish, LOAD_TIMEOUT_MS);
    void load().finally(finish);
    // Offline at launch: try again when the app returns to the foreground.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !clerk.loaded) void load();
    });
    return () => {
      active = false;
      stopListening();
      stopSignOut();
      clearTimeout(timeout);
      clearTimeout(retry);
      appState.remove();
    };
  }, []);

  const account = useMemo(() => (userId ? accountForUser(userId) : undefined), [userId]);
  return { account, hasFinishedLoading, isUnreachable };
}
