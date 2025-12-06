/**
 * Subscription Screen
 * Complete UI for viewing pricing plans, subscribing, and managing subscriptions
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  StyleSheet,
  SafeAreaView,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useAccount } from '@/providers/AccountProvider';
import { useThemeColor } from '@/hooks/useThemeColor';
import { ConnectWallet } from 'thirdweb/react';
import { LottieLoading } from '@/components/LottieLoading';
import { formatHumanDate } from '@/utils/time';
import {
  SUBSCRIPTION_PRODUCTS,
  type Tier,
} from '@/subscriptions/constants';

const STRIPE_PRICE_IDS: Partial<Record<Tier, string | undefined>> = {
  basic: process.env.EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID,
  pro: process.env.EXPO_PUBLIC_STRIPE_PRO_PRICE_ID,
};

const PRICING_PLANS = SUBSCRIPTION_PRODUCTS.map((product) => ({
  ...product,
  stripePriceId: STRIPE_PRICE_IDS[product.tier],
  popular: product.tier === 'pro',
}));

const PRIVACY_POLICY_URL = 'https://www.pryv.ai/privacy-policy';
const APPLE_TERMS_URL =
  'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';

export function SubscriptionScreen() {
  const router = useRouter();
  const { account, userHash } = useAccount();
  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const brandBlue = useThemeColor({}, 'brandBlue');

  // Use global subscription context - data is already prefetched at app level
  const {
    subscription,
    isSubscribed,
    loading,
    checking,
    error,
    subscribe,
    manageSubscription,
    refresh,
    provider,
    restorePurchases,
  } = useSubscriptionContext();

  const cancellationScheduled = Boolean(
    subscription &&
      (subscription.cancelAtPeriodEnd ?? subscription.cancel_at_period_end ?? false)
  );
  const cancellationTimestamp = subscription
    ? subscription.cancelAt ?? subscription.cancel_at
    : undefined;
  const cancellationDateLabel = formatHumanDate(cancellationTimestamp);
  const periodEndLabel = formatHumanDate(subscription?.periodEnd);
  const statusLabel = cancellationScheduled
    ? 'Cancelling at period end'
    : subscription?.status || 'active';
  const subscriptionProvider = (subscription?.provider ?? provider)?.toLowerCase();
  const isAppleSubscription = subscriptionProvider === 'apple';
  const hasStripeSubscription = subscriptionProvider === 'stripe';
  const hasAccountContext = Boolean(account && userHash);
  const shouldUseStripePortal = hasStripeSubscription && hasAccountContext;
  const showPeriodEndLabel =
    Boolean(periodEndLabel) && (!isAppleSubscription || cancellationScheduled);

  // Helper function to determine button text based on current tier
  const getButtonText = (planId: Tier): string => {
    const currentTier = subscription?.tier || 'free';
    
    if (currentTier === planId) {
      return 'Current Plan';
    }
    
    // Define tier hierarchy
    const tierRank: Record<string, number> = { free: 0, basic: 1, pro: 2 };
    const currentRank = tierRank[currentTier] || 0;
    const planRank = tierRank[planId] || 0;
    
    if (planRank > currentRank) {
      return `Upgrade to ${planId.charAt(0).toUpperCase() + planId.slice(1)}`;
    } else {
      return `Downgrade to ${planId.charAt(0).toUpperCase() + planId.slice(1)}`;
    }
  };

  const handleSubscribe = async (tier: Tier, priceId?: string) => {
    try {
      console.log('🎯 [SUBSCRIPTION_SCREEN] Subscribe clicked:', { tier, priceId });
      const result = await subscribe({ tier, priceId });
      
      if (result === 'success') {
        await refresh();
        Alert.alert(
          'Subscription Updated',
          'Thank you for subscribing! Your subscription will be active shortly.',
          [{ text: 'OK' }]
        );
      } else if (result === 'cancelled') {
        console.log('⚠️ [SUBSCRIPTION_SCREEN] User cancelled checkout');
      }
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION_SCREEN] Subscribe error:', err);
      Alert.alert('Error', err.message || 'Failed to subscribe');
    }
  };

  const handleManage = async () => {
    if (hasStripeSubscription && !shouldUseStripePortal) {
      Alert.alert(
        'Sign in required',
        'Connect your Pryv account before managing your Stripe subscription.'
      );
      return;
    }

    try {
      console.log('🔧 [SUBSCRIPTION_SCREEN] Manage clicked');
      await manageSubscription();
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION_SCREEN] Manage error:', err);
      Alert.alert('Error', err.message || 'Failed to open subscription management');
    }
  };

  const handleRestorePurchases = async () => {
    if (!restorePurchases) {
      return;
    }

    try {
      console.log('♻️ [SUBSCRIPTION_SCREEN] Restore purchases clicked');
      await restorePurchases();
      await refresh();
      console.log('✅ [SUBSCRIPTION_SCREEN] Restore complete, subscription refreshed');
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION_SCREEN] Restore error:', err);
      Alert.alert('Restore Failed', err.message || 'Could not restore purchases');
    }
  };

  const isAppleProvider = provider === 'apple';
  const appleEntitlementDetected = subscriptionProvider === 'apple';
  const needsAppleSync =
    appleEntitlementDetected &&
    !hasStripeSubscription &&
    (!isSubscribed || (subscription?.tier ?? 'free') === 'free');
  const canRestore =
    isAppleProvider && !hasStripeSubscription && typeof restorePurchases === 'function';
  const manageLabel = shouldUseStripePortal
    ? 'Manage on Stripe'
    : isAppleProvider
    ? 'Manage on Apple'
    : 'Manage Subscription';

  const handleOpenLink = async (url: string) => {
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) {
        await Linking.openURL(url);
      } else {
        Alert.alert('Unable to open link', 'Please try again later.');
      }
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION_SCREEN] Link open error:', err);
      Alert.alert('Unable to open link', err.message || 'Please try again later.');
    }
  };

  if (!account) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
        <View style={[styles.header, { borderBottomColor: border }]}>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={[styles.backButton, { color: brandBlue }]}>← Back</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: text }]}>Subscription</Text>
          <View style={{ width: 60 }} />
        </View>
        
        <View style={styles.connectContainer}>
          <Text style={[styles.title, { color: text }]}>Connect Your Wallet</Text>
          <Text style={[styles.subtitle, { color: subtext }]}>
            Please connect your wallet to view and manage subscriptions
          </Text>
          <View style={styles.connectButtonContainer}>
            <ConnectWallet />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: border }]}>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={[styles.backButton, { color: brandBlue }]}>← Back</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: text }]}>Subscription</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.headerSection}>
          <Text style={[styles.title, { color: text }]}>Subscription Plans</Text>
          <Text style={[styles.subtitle, { color: subtext }]}>
            Choose the plan that works best for you
          </Text>
        </View>

        <View style={[styles.privacyCard, { borderColor: brandBlue, backgroundColor: card }]}>
          <Text style={[styles.privacyTitle, { color: text }]}>Built for private work</Text>
          <Text style={[styles.privacyText, { color: subtext }]}>
            Private interaction with state-of-the-art models lets you harness cutting-edge intelligence for sensitive tasks while keeping your data confidential, removing 24 pieces of PII from text, images, and PDFs.
          </Text>
        </View>

        {needsAppleSync && (
          <View style={[styles.appleNoticeCard, { borderColor: brandBlue, backgroundColor: card }]}>
            <Text style={[styles.appleNoticeTitle, { color: brandBlue }]}>
              Apple subscription detected
            </Text>
            <Text style={[styles.appleNoticeText, { color: subtext }]}>
              We noticed an Apple purchase on this device that hasn&apos;t synced with Pryv yet. Restore purchases or open Apple&apos;s subscription screen to manage your plan.
            </Text>
            <View style={styles.appleNoticeActions}>
              <TouchableOpacity
                style={[styles.appleActionButton, { borderColor: brandBlue }]}
                onPress={handleManage}
                disabled={loading}
              >
                <Text style={[styles.appleActionText, { color: brandBlue }]}>{manageLabel}</Text>
              </TouchableOpacity>
              {canRestore && (
                <TouchableOpacity
                  style={[styles.appleActionButton, { borderColor: brandBlue }]}
                  onPress={handleRestorePurchases}
                  disabled={loading}
                >
                  <Text style={[styles.appleActionText, { color: brandBlue }]}>
                    Restore
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {/* Current Subscription Status */}
        {checking ? (
          <View style={styles.statusLoading}>
            <LottieLoading size={24} />
            <Text style={[styles.statusText, { color: subtext }]}>Checking subscription...</Text>
          </View>
        ) : isSubscribed && subscription ? (
          <View style={[styles.statusCard, { backgroundColor: card, borderColor: '#10b981' }]}>
            <View style={styles.statusHeader}>
              <Text style={[styles.statusTitle, { color: text }]}>Active Subscription</Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{(subscription.tier || 'PRO').toUpperCase()}</Text>
              </View>
            </View>
            <Text style={[styles.statusDetail, { color: subtext }]}>
              Status: {statusLabel}
            </Text>
            {provider && (
              <Text style={[styles.statusDetail, { color: subtext }]}>
                Provider: {provider === 'apple' ? 'Apple In-App Purchase' : 'Stripe'}
              </Text>
            )}
            {showPeriodEndLabel && (
              <Text style={[styles.statusDetail, { color: subtext }]}>
                {cancellationScheduled ? 'Access until:' : 'Renews:'} {periodEndLabel}
              </Text>
            )}
            {cancellationScheduled && cancellationDateLabel && (
              <Text style={[styles.statusDetail, { color: subtext }]}>
                Cancels on: {cancellationDateLabel}
              </Text>
            )}
            {(!hasStripeSubscription || shouldUseStripePortal) && (
              <TouchableOpacity
                style={[styles.manageButton, { backgroundColor: brandBlue }]}
                onPress={handleManage}
                disabled={loading}
              >
                {loading ? (
                  <LottieLoading size={24} />
                ) : (
                  <Text style={styles.manageButtonText}>{manageLabel}</Text>
                )}
              </TouchableOpacity>
            )}
            {canRestore && (
              <TouchableOpacity
                style={[styles.restoreButton, { borderColor: brandBlue }]}
                onPress={handleRestorePurchases}
                disabled={loading}
              >
                {loading ? (
                  <LottieLoading size={20} />
                ) : (
                  <Text style={[styles.restoreButtonText, { color: brandBlue }]}>
                    Restore Purchases
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {/* Error Display */}
        {error && (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Pricing Plans */}
        <View style={styles.plansContainer}>
          {PRICING_PLANS.map((plan) => (
            <View
              key={plan.tier}
              style={[
                styles.planCard,
                { backgroundColor: card, borderColor: border },
                plan.popular && styles.planCardPopular,
              ]}
            >
              {plan.popular && (
                <View style={styles.popularBadge}>
                  <Text style={styles.popularText}>MOST POPULAR</Text>
                </View>
              )}

              <Text style={[styles.planName, { color: text }]}>{plan.title}</Text>
              <Text style={[styles.planSubtitle, { color: subtext }]}>{plan.subtitle}</Text>
              <Text style={[styles.planPrice, { color: brandBlue }]}>{plan.formattedPrice}</Text>
              <Text style={[styles.planDuration, { color: subtext }]}>
                Billed every {plan.durationLabel}
              </Text>

              <View style={styles.featuresContainer}>
                {plan.features.map((feature, index) => (
                  <View key={index} style={styles.featureRow}>
                    <Text style={styles.checkmark}>✓</Text>
                    <Text style={[styles.featureText, { color: subtext }]}>{feature}</Text>
                  </View>
                ))}
              </View>

              <TouchableOpacity
                style={[
                  styles.subscribeButton,
                  { backgroundColor: brandBlue },
                  plan.popular && styles.subscribeButtonPopular,
                  (loading || (isSubscribed && subscription?.tier === plan.tier)) && styles.subscribeButtonDisabled,
                ]}
                onPress={() => handleSubscribe(plan.tier, plan.stripePriceId)}
                disabled={loading || (isSubscribed && subscription?.tier === plan.tier)}
              >
                {loading ? (
                  <LottieLoading size={28} />
                ) : (
                  <Text style={styles.subscribeButtonText}>
                    {getButtonText(plan.tier)}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          ))}
        </View>

        {/* Help Text */}
        <View style={styles.helpContainer}>
          <Text style={[styles.helpText, { color: subtext }]}>
            Payments are processed securely through Apple In-App Purchases on iOS and Stripe elsewhere.
          </Text>
        </View>

        <View style={[styles.legalContainer, { borderColor: border }]}>
          <Text style={[styles.legalHeading, { color: text }]}>Legal & Compliance</Text>
          <Text style={[styles.legalDescription, { color: subtext }]}>
            By subscribing you agree to the Apple Standard EULA. Review our policies any time:
          </Text>
          <View style={styles.legalLinks}>
            <TouchableOpacity onPress={() => handleOpenLink(APPLE_TERMS_URL)}>
              <Text style={[styles.legalLink, { color: brandBlue }]}>
                Apple Terms of Use (EULA)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleOpenLink(PRIVACY_POLICY_URL)}>
              <Text style={[styles.legalLink, { color: brandBlue }]}>Privacy Policy</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backButton: {
    fontSize: 16,
    fontWeight: '500',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  content: {
    flex: 1,
  },
  headerSection: {
    padding: 24,
    paddingTop: 32,
    alignItems: 'center',
  },
  connectContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  connectButtonContainer: {
    marginTop: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    textAlign: 'center',
  },
  statusCard: {
    margin: 16,
    padding: 20,
    borderRadius: 12,
    borderWidth: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  statusLoading: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
    gap: 8,
  },
  statusText: {
    fontSize: 14,
  },
  statusHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  statusTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  badge: {
    backgroundColor: '#10b981',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  statusDetail: {
    fontSize: 14,
    marginBottom: 4,
  },
  manageButton: {
    marginTop: 16,
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  manageButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  restoreButton: {
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  restoreButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  errorCard: {
    margin: 16,
    padding: 16,
    backgroundColor: '#fef2f2',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  errorText: {
    color: '#dc2626',
    fontSize: 14,
  },
  plansContainer: {
    padding: 16,
    gap: 16,
  },
  planCard: {
    borderRadius: 12,
    padding: 24,
    borderWidth: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  planCardPopular: {
    borderColor: '#3b82f6',
    borderWidth: 3,
  },
  popularBadge: {
    position: 'absolute',
    top: -12,
    alignSelf: 'center',
    backgroundColor: '#3b82f6',
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 12,
  },
  popularText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  planName: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  planSubtitle: {
    fontSize: 16,
    marginBottom: 6,
  },
  planPrice: {
    fontSize: 32,
    fontWeight: 'bold',
    marginBottom: 24,
  },
  planDuration: {
    fontSize: 14,
    marginBottom: 16,
  },
  featuresContainer: {
    marginBottom: 24,
    gap: 12,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checkmark: {
    fontSize: 18,
    color: '#10b981',
    fontWeight: 'bold',
  },
  featureText: {
    fontSize: 16,
    flex: 1,
  },
  subscribeButton: {
    padding: 16,
    borderRadius: 8,
    alignItems: 'center',
  },
  subscribeButtonPopular: {
    backgroundColor: '#2563eb',
  },
  subscribeButtonDisabled: {
    backgroundColor: '#9ca3af',
  },
  subscribeButtonText: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: 'bold',
  },
  helpContainer: {
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  privacyCard: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 16,
    borderRadius: 12,
    borderWidth: 2,
  },
  privacyTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 6,
  },
  privacyText: {
    fontSize: 14,
    lineHeight: 20,
  },
  appleNoticeCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  appleNoticeTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  appleNoticeText: {
    fontSize: 13,
    lineHeight: 18,
  },
  appleNoticeActions: {
    flexDirection: 'row',
    gap: 12,
  },
  appleActionButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appleActionText: {
    fontSize: 14,
    fontWeight: '600',
  },
  helpText: {
    fontSize: 14,
    textAlign: 'center',
  },
  legalContainer: {
    marginHorizontal: 16,
    marginTop: 8,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  legalHeading: {
    fontSize: 16,
    fontWeight: '600',
  },
  legalDescription: {
    fontSize: 13,
    lineHeight: 18,
  },
  legalLinks: {
    gap: 8,
  },
  legalLink: {
    fontSize: 14,
    fontWeight: '600',
  },
});
