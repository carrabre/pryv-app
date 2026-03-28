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
  const canvas = useThemeColor({}, 'canvas');
  const surface = useThemeColor({}, 'surface');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const brandGradientStart = useThemeColor({}, 'brandGradientStart');
  const brandGradientMid = useThemeColor({}, 'brandGradientMid');
  const brandGradientEnd = useThemeColor({}, 'brandGradientEnd');
  const heroGlow = useThemeColor(
    { light: 'rgba(92,190,254,0.16)', dark: 'rgba(92,190,254,0.18)' },
    'brandBlueMuted'
  );
  const heroGlowSoft = useThemeColor(
    { light: 'rgba(92,190,254,0.1)', dark: 'rgba(92,190,254,0.12)' },
    'surfaceBrandMuted'
  );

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
    <View style={[styles.screen, { backgroundColor: canvas }]}>
      <View pointerEvents="none" style={[styles.heroGlowOne, { backgroundColor: heroGlow }]} />
      <View pointerEvents="none" style={[styles.heroGlowTwo, { backgroundColor: heroGlowSoft }]} />

      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.content}>
          <View style={[styles.logoShell, { backgroundColor: surface, borderColor: border }]}>
            <PryvLogo size={140} glow style={styles.logo} />
          </View>
          <Text style={[styles.subtitle, { color: textSecondary }]}>
            Private AI chat, built to feel clean and calm from the first screen.
          </Text>
          <TouchableOpacity activeOpacity={0.9} onPress={handleOpenAuth} style={styles.primaryButtonWrap}>
            <LinearGradient
              colors={[brandGradientStart, brandGradientMid, brandGradientEnd]}
              start={{ x: 0, y: 0.15 }}
              end={{ x: 1, y: 0.95 }}
              style={styles.primaryButton}
            >
              <Text style={[styles.primaryButtonText, { color: text }]}>Sign In</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      {showAuthOverlay ? (
        <AuthSheet allowDismiss onDismiss={handleDismissAuth} />
      ) : null}
    </View>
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
  heroGlowOne: {
    position: 'absolute',
    top: 80,
    right: -42,
    width: 250,
    height: 250,
    borderRadius: 125,
  },
  heroGlowTwo: {
    position: 'absolute',
    bottom: 110,
    left: -70,
    width: 230,
    height: 230,
    borderRadius: 115,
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
