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

const PRICING_PLANS = [
  {
    id: 'basic',
    name: 'Basic',
    price: '$9.99/month',
    priceId: process.env.EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID,
    features: [
      '200-1200 messages per month',
      'Increased access to State of the Art AI Models:',
      'OpenAI, Grok, Anthropic, and Gemini',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    price: '$19.99/month',
    priceId: process.env.EXPO_PUBLIC_STRIPE_PRO_PRICE_ID,
    features: [
      'All in basic plus:',
      '1,300-3,000 messages per month',
      'Priority support',
      'First access to API',
    ],
    popular: true,
  },
];

type SectionKey = 'status' | 'plans' | 'privacy' | 'help';

export function SubscriptionScreen() {
  const router = useRouter();
  const { account, userHash } = useAccount();
  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const [openSections, setOpenSections] = React.useState<Record<SectionKey, boolean>>({
    status: true,
    plans: true,
    privacy: false,
    help: false,
  });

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

  // Helper function to determine button text based on current tier
  const getButtonText = (planId: string): string => {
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

  const handleSubscribe = async (tier: 'basic' | 'pro', priceId?: string) => {
    try {
      console.log('🎯 [SUBSCRIPTION_SCREEN] Subscribe clicked:', { tier, priceId });
      const result = await subscribe({ tier, priceId });
      
      if (result === 'success') {
        Alert.alert(
          'Subscription Updated',
          'Thank you for subscribing! Your subscription will be active shortly.',
          [{ text: 'OK', onPress: () => refresh() }]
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
    try {
      console.log('🔧 [SUBSCRIPTION_SCREEN] Manage clicked');
      await manageSubscription();
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION_SCREEN] Manage error:', err);
      Alert.alert('Error', err.message || 'Failed to open subscription management');
    }
  };

  const toggleSection = (key: SectionKey) => {
    setOpenSections((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const renderAccordionSection = (
    key: SectionKey,
    title: string,
    description: string,
    content: React.ReactNode
  ) => (
    <View style={[styles.accordionSection, { backgroundColor: card, borderColor: border }]}>
      <TouchableOpacity style={styles.accordionHeader} onPress={() => toggleSection(key)}>
        <View style={styles.accordionHeaderText}>
          <Text style={[styles.accordionTitle, { color: text }]}>{title}</Text>
          <Text style={[styles.accordionSubtitle, { color: subtext }]}>{description}</Text>
        </View>
        <Text style={[styles.accordionIndicator, { color: brandBlue }]}>
          {openSections[key] ? '−' : '+'}
        </Text>
      </TouchableOpacity>
      {openSections[key] && <View style={styles.accordionContent}>{content}</View>}
    </View>
  );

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

        <View style={styles.accordionList}>
          {renderAccordionSection(
            'status',
            'Your subscription',
            'See your current plan details and manage billing',
            <>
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
                  {periodEndLabel && (
                    <Text style={[styles.statusDetail, { color: subtext }]}>
                      {cancellationScheduled ? 'Access until:' : 'Renews:'} {periodEndLabel}
                    </Text>
                  )}
                  {cancellationScheduled && cancellationDateLabel && (
                    <Text style={[styles.statusDetail, { color: subtext }]}>
                      Cancels on: {cancellationDateLabel}
                    </Text>
                  )}
                  <TouchableOpacity
                    style={[styles.manageButton, { backgroundColor: brandBlue }]}
                    onPress={handleManage}
                    disabled={loading}
                  >
                    {loading ? (
                      <LottieLoading size={24} />
                    ) : (
                      <Text style={styles.manageButtonText}>Manage Subscription</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ) : (
                <Text style={[styles.statusText, { color: subtext }]}>
                  You do not have an active subscription yet. Choose a plan below to get started.
                </Text>
              )}

              {error && (
                <View style={styles.errorCard}>
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}
            </>
          )}

          {renderAccordionSection(
            'plans',
            'Plans & pricing',
            'Upgrade or downgrade to the tier that fits your usage',
            <View style={styles.plansContainer}>
              {PRICING_PLANS.map((plan) => (
                <View
                  key={plan.id}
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

                  <Text style={[styles.planName, { color: text }]}>{plan.name}</Text>
                  <Text style={[styles.planPrice, { color: brandBlue }]}>{plan.price}</Text>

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
                      (loading || (isSubscribed && subscription?.tier === plan.id)) && styles.subscribeButtonDisabled,
                    ]}
                    onPress={() => handleSubscribe(plan.id as 'basic' | 'pro', plan.priceId)}
                    disabled={loading || (isSubscribed && subscription?.tier === plan.id)}
                  >
                    {loading ? (
                      <LottieLoading size={28} />
                    ) : (
                      <Text style={styles.subscribeButtonText}>
                        {getButtonText(plan.id)}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          {renderAccordionSection(
            'privacy',
            'Privacy & data handling',
            'How Pryv protects sensitive work and PII',
            <View style={[styles.privacyCard, { borderColor: brandBlue, backgroundColor: card }]}>
              <Text style={[styles.privacyTitle, { color: text }]}>Built for private work</Text>
              <Text style={[styles.privacyText, { color: subtext }]}>
                Private interaction with state-of-the-art models lets you harness cutting-edge intelligence for sensitive tasks while keeping your data confidential, removing 24 pieces of PII from text, images, and PDFs.
              </Text>
            </View>
          )}

          {renderAccordionSection(
            'help',
            'Billing help',
            'Learn how payments work and where to get support',
            <View style={styles.helpContainer}>
              <Text style={[styles.helpText, { color: subtext }]}>
                Payments are processed securely through Stripe.
              </Text>
              <TouchableOpacity
                style={[styles.learnMoreButton, { borderColor: brandBlue }]}
                onPress={() => Linking.openURL('https://pryv.xyz')}
              >
                <Text style={[styles.learnMoreText, { color: brandBlue }]}>Learn more about Pryv</Text>
              </TouchableOpacity>
            </View>
          )}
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
  planPrice: {
    fontSize: 32,
    fontWeight: 'bold',
    marginBottom: 24,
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
    paddingVertical: 8,
    alignItems: 'center',
    gap: 12,
  },
  privacyCard: {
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
  helpText: {
    fontSize: 14,
    textAlign: 'center',
  },
  accordionList: {
    paddingHorizontal: 16,
    gap: 12,
    paddingBottom: 24,
  },
  accordionSection: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  accordionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
    gap: 12,
  },
  accordionHeaderText: {
    flex: 1,
  },
  accordionTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  accordionSubtitle: {
    fontSize: 14,
    marginTop: 2,
  },
  accordionIndicator: {
    fontSize: 20,
    fontWeight: '700',
  },
  accordionContent: {
    paddingTop: 12,
    gap: 12,
  },
  learnMoreButton: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  learnMoreText: {
    fontWeight: '600',
    fontSize: 14,
  },
});
