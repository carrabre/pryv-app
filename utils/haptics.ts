/**
 * Haptic Feedback Utilities
 */

import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

const canHaptic = () => Platform.OS !== 'web';

const safeFireAndForget = (fn: () => Promise<unknown>) => {
  if (!canHaptic()) return;
  try {
    void fn().catch(() => {
      // no-op: haptics are best-effort and can fail on simulators/devices
    });
  } catch {
    // no-op
  }
};

export const hapticLight = () => {
  safeFireAndForget(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
};

export const hapticMedium = () => {
  safeFireAndForget(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
};

export const hapticHeavy = () => {
  safeFireAndForget(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy));
};

export const hapticSuccess = () => {
  safeFireAndForget(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
};

export const hapticWarning = () => {
  safeFireAndForget(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
};

export const hapticError = () => {
  safeFireAndForget(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
};

