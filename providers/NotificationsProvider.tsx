import React, { useEffect, useRef } from 'react';
import { useRouter } from 'expo-router';
import { useAccount } from '@/providers/AccountProvider';
import { buildTeeEnclaveUrl } from '@/constants/api';
import { buildApiHeaders, generateUuid } from '@/utils/api';
import { registerForPushNotificationsAsync } from '@/utils/notifications';

type ExpoNotificationsModule = typeof import('expo-notifications');

const getNotificationsModule = (): ExpoNotificationsModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-notifications') as ExpoNotificationsModule;
  } catch (err) {
    return null;
  }
};

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { userHash, isAuthenticated } = useAccount();
  const uploadedForUserRef = useRef<string | null>(null);
  const tokenRef = useRef<string | null>(null);

  // Upload token whenever we have a userHash (best-effort).
  useEffect(() => {
    if (!isAuthenticated || !userHash) return;
    if (uploadedForUserRef.current === userHash && tokenRef.current) return;

    const run = async () => {
      const token = tokenRef.current || (await registerForPushNotificationsAsync());
      tokenRef.current = token;
      if (!token) return;

      const url = buildTeeEnclaveUrl('/user/push-token');
      if (!url) {
        return;
      }

      const requestId = generateUuid();

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: buildApiHeaders(undefined, requestId),
          body: JSON.stringify({ userId: userHash, expoPushToken: token }),
        });
        const text = await res.text();
        if (!res.ok) {
          return;
        }
        uploadedForUserRef.current = userHash;
      } catch (err) {
      }
    };

    run();
  }, [isAuthenticated, userHash]);

  // Handle notification taps.
  useEffect(() => {
    const Notifications = getNotificationsModule();
    if (!Notifications) {
      // App can run without notifications native module; push requires rebuilding the dev client.
      return;
    }

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data: any = response?.notification?.request?.content?.data || {};
      const chatId = typeof data.chatId === 'string' ? data.chatId : undefined;
      if (chatId) {
        router.push({ pathname: '/chat', params: { chatId } });
      } else {
        router.push('/chat');
      }
    });

    return () => sub.remove();
  }, [router]);

  return <>{children}</>;
}


