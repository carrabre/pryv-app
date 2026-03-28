import React, { useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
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
  const showAuthOverlay = overlay === 'auth';

  const handleOpenAuth = useCallback(() => {
    router.push({ pathname: '/', params: { overlay: 'auth' } });
  }, [router]);

  const handleDismissAuth = useCallback(() => {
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
        <View style={styles.content}>
          <Pressable
            accessibilityLabel="Open sign in"
            accessibilityRole="button"
            hitSlop={24}
            onPress={handleOpenAuth}
            style={styles.logoButton}
          >
            <PryvLogo size={140} glow style={styles.logo} />
          </Pressable>
        </View>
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
  logoButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    marginBottom: 0,
  },
});
