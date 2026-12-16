import { Platform } from 'react-native';
import Constants from 'expo-constants';

type ExpoNotificationsModule = typeof import('expo-notifications');

const getNotificationsModule = (): ExpoNotificationsModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-notifications') as ExpoNotificationsModule;
  } catch (err) {
    return null;
  }
};

const getExpoProjectId = (): string | undefined => {
  // SDKs vary: try common locations.
  const anyConstants: any = Constants as any;
  return (
    anyConstants?.expoConfig?.extra?.eas?.projectId ||
    anyConstants?.easConfig?.projectId ||
    anyConstants?.expoConfig?.extra?.projectId
  );
};

export async function registerForPushNotificationsAsync(): Promise<string | null> {
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications) {
      return null;
    }

    // Configure handler only once we know the module is present.
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      return null;
    }

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'default',
        importance: Notifications.AndroidImportance.MAX,
      });
    }

    const projectId = getExpoProjectId();
    const tokenResult = projectId
      ? await Notifications.getExpoPushTokenAsync({ projectId })
      : await Notifications.getExpoPushTokenAsync();

    const token = tokenResult?.data;
    if (!token) {
      return null;
    }

    return token;
  } catch (err) {
    return null;
  }
}


