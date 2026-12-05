import React, { useCallback, useEffect, useState } from 'react';
import { Button, Pressable, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthSheet } from '@/components/AuthSheet';
import { PryvLogo } from '@/components/PryvLogo';
import { useThemeColor } from '@/hooks/useThemeColor';

export function HomeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const brandGradientStart = useThemeColor({}, 'canvas');
  const brandGradientMid = useThemeColor({}, 'surfaceBrandMuted');
  const brandGradientEnd = useThemeColor({}, 'surfaceBrand');

  const rawOverlay = params?.overlay;
  const overlay =
    typeof rawOverlay === 'string'
      ? rawOverlay
      : Array.isArray(rawOverlay)
      ? rawOverlay[0]
      : undefined;
  const [hasDismissedAuth, setHasDismissedAuth] = useState(false);
  const showAuthOverlay = overlay === 'auth' || !hasDismissedAuth;

  useEffect(() => {
    if (overlay === 'auth') {
      setHasDismissedAuth(false);
    }
  }, [overlay]);

  const handleOpenAuth = useCallback(() => {
    setHasDismissedAuth(false);
    router.push({ pathname: '/', params: { overlay: 'auth' } });
  }, [router]);

  const handleDismissAuth = useCallback(() => {
    setHasDismissedAuth(true);
    router.replace('/');
  }, [router]);

  return (
    <LinearGradient
      colors={[brandGradientStart, brandGradientMid, brandGradientEnd]}
      start={{ x: 0, y: 0.02 }}
      end={{ x: 1, y: 1 }}
      style={styles.screen}
    >
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <Pressable
          accessibilityLabel="Open sign in"
          accessibilityRole="button"
          hitSlop={24}
          onPress={handleOpenAuth}
          style={styles.content}
        >
          <PryvLogo size={140} glow style={styles.logo} />
        </Pressable>
        <Button title="Open offline backup" onPress={() => router.push('/recovery')} />
      </SafeAreaView>

      {showAuthOverlay ? (
        <AuthSheet allowDismiss onDismiss={handleDismissAuth} />
      ) : null}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  logo: {
    marginBottom: 0,
  },
});
