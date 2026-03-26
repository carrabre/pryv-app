import React, { useCallback, useRef } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthSheet } from '@/components/AuthSheet';
import { PryvLogo } from '@/components/PryvLogo';
import { SUBSCRIPTION_PRODUCTS } from '@/subscriptions/constants';

const HOME_GRADIENT = ['#EDF9FF', '#CDEEFF', '#95D6FF', '#EAF7FF'] as const;
const PLAN_BADGE_GRADIENT = ['#D5F0FF', '#78CBFF', '#A9E0FF'] as const;

export function HomeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const scrollViewRef = useRef<ScrollView>(null);
  const plansOffsetRef = useRef<number>(0);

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

  const handlePlansLayout = useCallback((event: LayoutChangeEvent) => {
    plansOffsetRef.current = event.nativeEvent.layout.y;
  }, []);

  const handleScrollToPlans = useCallback(() => {
    scrollViewRef.current?.scrollTo({
      y: Math.max(0, plansOffsetRef.current - 28),
      animated: true,
    });
  }, []);

  return (
    <LinearGradient colors={HOME_GRADIENT} start={{ x: 0.08, y: 0.02 }} end={{ x: 0.9, y: 1 }} style={styles.gradient}>
      <View pointerEvents="none" style={styles.heroGlowOne} />
      <View pointerEvents="none" style={styles.heroGlowTwo} />
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.heroHeader}>
            <View style={styles.heroBadge}>
              <Text style={styles.heroBadgeText}>Private AI. Wallet-secured.</Text>
            </View>
          </View>

          <View style={styles.heroBody}>
            <PryvLogo size={124} glow style={styles.heroLogo} />
            <Text style={styles.heroTitle}>Private AI for sensitive conversations.</Text>
            <Text style={styles.heroSubtitle}>
              Pryv keeps billing, sign-in, and chat access in one place so you can move from secure
              onboarding to a paid plan without leaving the app.
            </Text>
          </View>

          <View style={styles.heroActions}>
            <TouchableOpacity activeOpacity={0.9} onPress={handleOpenAuth} style={styles.primaryButton}>
              <Text style={styles.primaryButtonText}>Sign In</Text>
            </TouchableOpacity>
            <TouchableOpacity activeOpacity={0.86} onPress={handleScrollToPlans} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>View Plans</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.previewCard}>
            <Text style={styles.previewEyebrow}>What changes after sign-in</Text>
            <Text style={styles.previewBody}>
              Browse plan pricing, purchase Pryv Basic or Pryv Pro with Apple In-App Purchase on
              iPhone, and unlock chat as soon as billing is active.
            </Text>
          </View>

          <View onLayout={handlePlansLayout} style={styles.planSection}>
            <View style={styles.planSectionHeader}>
              <Text style={styles.planSectionTitle}>Paid plans only</Text>
              <Text style={styles.planSectionSubtitle}>
                Pick the tier that matches your workload. Purchases start after secure sign-in.
              </Text>
            </View>

            {SUBSCRIPTION_PRODUCTS.map((plan) => (
              <View key={plan.tier} style={styles.planCard}>
                <View style={styles.planTopRow}>
                  <LinearGradient
                    colors={PLAN_BADGE_GRADIENT}
                    start={{ x: 0.05, y: 0.3 }}
                    end={{ x: 1, y: 0.7 }}
                    style={styles.planBadge}
                  >
                    <Text style={styles.planBadgeText}>{plan.tier === 'basic' ? 'Basic' : 'Pro'}</Text>
                  </LinearGradient>
                  <Text style={styles.planPrice}>{plan.formattedPrice}</Text>
                </View>
                <Text style={styles.planTitle}>{plan.title}</Text>
                <Text style={styles.planSubtitle}>{plan.subtitle}</Text>
                <View style={styles.featureList}>
                  {plan.features.map((feature) => (
                    <Text key={feature} style={styles.featureText}>
                      • {feature}
                    </Text>
                  ))}
                </View>
              </View>
            ))}
          </View>

          <View style={styles.footerCard}>
            <Text style={styles.footerTitle}>Ready to continue?</Text>
            <Text style={styles.footerBody}>
              Sign in first. After that, Pryv routes you into chat, settings, and Apple billing with
              the same account state.
            </Text>
            <TouchableOpacity activeOpacity={0.9} onPress={handleOpenAuth} style={styles.footerButton}>
              <Text style={styles.footerButtonText}>Open Sign In</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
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
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 36,
    gap: 22,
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
    top: 284,
    left: -54,
    width: 218,
    height: 218,
    borderRadius: 109,
    backgroundColor: 'rgba(120,205,255,0.22)',
  },
  heroHeader: {
    alignItems: 'flex-start',
  },
  heroBadge: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.82)',
  },
  heroBadgeText: {
    color: '#235D86',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  heroBody: {
    alignItems: 'center',
    paddingTop: 10,
    gap: 14,
  },
  heroLogo: {
    marginBottom: 4,
  },
  heroTitle: {
    color: '#09253A',
    fontSize: 34,
    lineHeight: 38,
    fontWeight: '800',
    letterSpacing: -1.1,
    textAlign: 'center',
    maxWidth: 320,
  },
  heroSubtitle: {
    color: '#305E7C',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    maxWidth: 330,
  },
  heroActions: {
    gap: 12,
  },
  primaryButton: {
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
  secondaryButton: {
    minHeight: 52,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(13,47,72,0.12)',
    backgroundColor: 'rgba(255,255,255,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    color: '#123D59',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  previewCard: {
    borderRadius: 24,
    padding: 18,
    backgroundColor: 'rgba(255,255,255,0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.82)',
    gap: 10,
  },
  previewEyebrow: {
    color: '#1C597E',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: -0.2,
    textTransform: 'uppercase',
  },
  previewBody: {
    color: '#315E7B',
    fontSize: 14,
    lineHeight: 21,
  },
  planSection: {
    gap: 14,
  },
  planSectionHeader: {
    gap: 8,
  },
  planSectionTitle: {
    color: '#0D2F48',
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '800',
    letterSpacing: -0.9,
  },
  planSectionSubtitle: {
    color: '#356480',
    fontSize: 14,
    lineHeight: 21,
  },
  planCard: {
    borderRadius: 24,
    padding: 18,
    backgroundColor: 'rgba(255,255,255,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.86)',
    gap: 12,
  },
  planTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  planBadge: {
    minHeight: 30,
    borderRadius: 999,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planBadgeText: {
    color: '#07314A',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  planPrice: {
    color: '#0D2F48',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  planTitle: {
    color: '#09253A',
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '800',
    letterSpacing: -0.7,
  },
  planSubtitle: {
    color: '#356480',
    fontSize: 14,
    lineHeight: 20,
  },
  featureList: {
    gap: 8,
  },
  featureText: {
    color: '#123D59',
    fontSize: 14,
    lineHeight: 20,
  },
  footerCard: {
    borderRadius: 28,
    padding: 20,
    backgroundColor: '#0C2C44',
    gap: 12,
  },
  footerTitle: {
    color: '#FFFFFF',
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '800',
    letterSpacing: -0.7,
  },
  footerBody: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 14,
    lineHeight: 21,
  },
  footerButton: {
    marginTop: 4,
    minHeight: 52,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  footerButtonText: {
    color: '#0C2C44',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
});
