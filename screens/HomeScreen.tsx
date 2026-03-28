import React, { useCallback } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthSheet } from '@/components/AuthSheet';
import { PryvLogo } from '@/components/PryvLogo';
import { useThemeColor } from '@/hooks/useThemeColor';

export function HomeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const surface = useThemeColor({}, 'surface');
  const border = useThemeColor({}, 'border');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const primaryForeground = useThemeColor({}, 'primaryForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');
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
          <View style={[styles.logoShell, { backgroundColor: surface, borderColor: border }]}>
            <PryvLogo size={140} glow style={styles.logo} />
          </View>
          <Text style={[styles.subtitle, { color: textSecondary }]}>
            Private AI chat, built to feel clean and calm from the first screen.
          </Text>
          <TouchableOpacity activeOpacity={0.9} onPress={handleOpenAuth} style={styles.primaryButtonWrap}>
            <View style={[styles.primaryButton, { backgroundColor: brandBlue }]}>
              <Text style={[styles.primaryButtonText, { color: primaryForeground }]}>Sign In</Text>
            </View>
          </TouchableOpacity>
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
    gap: 18,
  },
  logoShell: {
    borderWidth: 1,
    borderRadius: 32,
    paddingHorizontal: 28,
    paddingVertical: 24,
  },
  logo: {
    marginBottom: 6,
  },
  subtitle: {
    maxWidth: 280,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  primaryButtonWrap: {
    width: '100%',
    maxWidth: 320,
  },
  primaryButton: {
    width: '100%',
    minHeight: 62,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#57BCFF',
    shadowOpacity: 0.22,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
});
