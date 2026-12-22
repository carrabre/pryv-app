import React, { useEffect } from 'react';
import { useRouter } from 'expo-router';

type ExpoNotificationsModule = typeof import('expo-notifications');

const getNotificationsModule = (): ExpoNotificationsModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-notifications') as ExpoNotificationsModule;
  } catch (err) {
    return null;
  }
};

/**
 * Opens the chat of a tapped notification. The app neither asks for permission nor registers the
 * phone for push, because no Pryv server can send a notification yet.
 */
export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();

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
