import React, { useCallback } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthSheet } from '@/components/AuthSheet';
import { PryvLogo } from '@/components/PryvLogo';

const HOME_GRADIENT = ['#EDF9FF', '#CDEEFF', '#95D6FF', '#EAF7FF'] as const;

export function HomeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();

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
    <LinearGradient colors={HOME_GRADIENT} start={{ x: 0.08, y: 0.02 }} end={{ x: 0.9, y: 1 }} style={styles.gradient}>
      <View pointerEvents="none" style={styles.heroGlowOne} />
      <View pointerEvents="none" style={styles.heroGlowTwo} />

      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.content}>
          <PryvLogo size={140} glow style={styles.logo} />
          <TouchableOpacity activeOpacity={0.9} onPress={handleOpenAuth} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Sign In</Text>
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
  gradient: {
    flex: 1,
    backgroundColor: '#EAF7FF',
  },
  safeArea: {
    flex: 1,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 28,
  },
  heroGlowOne: {
    position: 'absolute',
    top: 54,
    right: -18,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(255,255,255,0.48)',
  },
  heroGlowTwo: {
    position: 'absolute',
    bottom: 120,
    left: -54,
    width: 218,
    height: 218,
    borderRadius: 109,
    backgroundColor: 'rgba(120,205,255,0.22)',
  },
  logo: {
    marginBottom: 6,
  },
  primaryButton: {
    width: '100%',
    maxWidth: 320,
    minHeight: 58,
    borderRadius: 22,
    backgroundColor: '#0D2F48',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#57BCFF',
    shadowOpacity: 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
});
