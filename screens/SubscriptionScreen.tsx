/**
 * Subscription Screen
 * Complete UI for viewing pricing plans, subscribing, and managing subscriptions
 */

import React, { useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  StyleSheet,
  SafeAreaView,
  Linking,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useAccount } from '@/providers/AccountProvider';
import { useThemeColor } from '@/hooks/useThemeColor';
import { LottieLoading } from '@/components/LottieLoading';
import { LoadingScreen } from '@/components/LoadingScreen';
import { formatHumanDate } from '@/utils/time';
import {
  APPLE_IAP_ENABLED,
  STRIPE_CHECKOUT_ENABLED,
  resolveSubscriptionPurchasePlatform,
  type Tier,
} from '@/subscriptions/constants';
import {
  getEntitlementPeriodEnd,
  getEntitlementProvider,
  getEntitlementStatusLabel,
  getEntitlementTier,
  hasPaidEntitlement,
  isEntitlementEndingSoon,
} from '@/subscriptions/entitlement';
import { getSubscriptionPlanAction } from '@/subscriptions/presentation';

const STRIPE_PRICE_IDS: Partial<Record<Tier, string | undefined>> = {
  basic: process.env.EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID,
  pro: process.env.EXPO_PUBLIC_STRIPE_PRO_PRICE_ID,
};

const PRIVACY_POLICY_URL = 'https://www.pryv.ai/privacy-policy';
const TERMS_OF_USE_URL = 'https://www.pryv.ai/terms-of-use';

export function SubscriptionScreen() {
  const router = useRouter();
  const {
    account,
    userHash,
    hasResolvedAuth,
    isAuthenticated,
    canSignAuthenticatedRequests,
    isLoading: authLoading,
    refreshUser,
  } = useAccount();
  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const brandBlue = useThemeColor({}, 'brandBlue');

  // Use global subscription context - data is already prefetched at app level
  const {
    subscription,
    loading,
    checking,
    error,
    subscribe,
    manageSubscription,
    refresh,
    provider,
    restorePurchases,
    productCatalog,
  } = useSubscriptionContext();

  const hasPaidSubscription = hasPaidEntitlement(subscription);
  const subscriptionProvider =
    getEntitlementProvider(subscription) ??
    (provider === 'apple' || provider === 'stripe' ? provider : undefined);
  const isAppleSubscription =
    hasPaidSubscription && subscriptionProvider === 'apple';
  const hasStripeSubscription =
    hasPaidSubscription && subscriptionProvider === 'stripe';
  const cancellationScheduled = isEntitlementEndingSoon(subscription);
  const cancellationTimestamp =
    subscription?.cancelAt ??
    subscription?.cancel_at ??
    getEntitlementPeriodEnd(subscription);
  const cancellationDateLabel = formatHumanDate(cancellationTimestamp);
  const periodEndLabel = formatHumanDate(getEntitlementPeriodEnd(subscription));
  const statusLabel = getEntitlementStatusLabel(subscription);
  const hasSessionContext = Boolean(userHash);
  const isWalletReadyForSubscription = Boolean(account?.address) && canSignAuthenticatedRequests;
  const shouldUseStripePortal = hasStripeSubscription && hasSessionContext;
  const stripeManagedAccount = hasStripeSubscription && shouldUseStripePortal;
  const isSubscriptionStatePending =
    isAuthenticated &&
    hasSessionContext &&
    !hasPaidSubscription &&
    (!isWalletReadyForSubscription || checking);
  const showReconnectNotice = isAuthenticated && !isWalletReadyForSubscription;
  const showPeriodEndLabel = Boolean(periodEndLabel) && hasPaidSubscription;
  const activePaidTier = getEntitlementTier(subscription);
  const purchasePlatform = resolveSubscriptionPurchasePlatform({
    appleIapEnabled: APPLE_IAP_ENABLED,
    platformOs: Platform.OS,
    stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
  });
  const isApplePurchasePlatform = purchasePlatform === 'apple';
  const canStartNewSubscription = purchasePlatform !== 'none';
  const subscriptionUnavailableInThisBuild =
    !hasPaidSubscription && !canStartNewSubscription;
  const canRestore =
    isApplePurchasePlatform &&
    typeof restorePurchases === 'function' &&
    !hasStripeSubscription;
  const showPricingPlans = !hasPaidSubscription && !isSubscriptionStatePending;
  const pricingPlans = useMemo(
    () =>
      productCatalog.map((product) => ({
        ...product,
        stripePriceId: STRIPE_PRICE_IDS[product.tier],
        popular: product.tier === 'pro',
      })),
    [productCatalog]
  );
  const showAppleProductsUnavailable =
    isApplePurchasePlatform &&
    showPricingPlans &&
    !checking &&
    !loading &&
    pricingPlans.length === 0;
  const hasRetryableAppleVerificationError =
    typeof error === 'string' &&
    error.toLowerCase().includes('server verification is temporarily unavailable');
  const screenTitle = isSubscriptionStatePending
    ? 'Checking Your Subscription'
    : stripeManagedAccount
    ? 'Manage Your Subscription'
    : hasPaidSubscription
    ? 'Your Subscription'
    : subscriptionUnavailableInThisBuild
    ? 'Subscriptions Unavailable'
    : canRestore
    ? 'Choose an Apple Plan'
    : 'Choose a Paid Plan';
  const screenSubtitle = isSubscriptionStatePending
    ? 'We are reconnecting your wallet to refresh billing state before showing purchase or management options.'
    : stripeManagedAccount
    ? 'This account is billed through Stripe. Use the billing portal to change plans, update payment details, or cancel.'
    : isAppleSubscription && hasPaidSubscription
    ? 'This account is billed through Apple. Open Apple subscription settings to manage renewals or cancellation.'
    : subscriptionUnavailableInThisBuild
    ? 'New subscriptions are disabled in this build. Existing Stripe subscribers can still manage billing from the app.'
    : canRestore
    ? 'New iPhone subscriptions use Apple In-App Purchase. If this account already has a web Stripe subscription, the app will unlock automatically instead of offering Apple checkout.'
    : 'Pryv is paid-only. Subscribe to unlock chat access.';

  const handleSubscribe = async (tier: Tier, priceId?: string) => {
    if (!isAuthenticated) {
      router.replace('/login');
      return;
    }

    if (!isWalletReadyForSubscription) {
      Alert.alert(
        'Wallet reconnecting',
        'Your session is restored, but the wallet is still reconnecting. Please wait a moment and try again.'
      );
      return;
    }

    if (!canStartNewSubscription) {
      Alert.alert(
        'Subscriptions unavailable',
        'New subscriptions are disabled in this build.'
      );
      return;
    }

    if (stripeManagedAccount) {
      await handleManage();
      return;
    }

    if (isAppleSubscription && hasPaidSubscription) {
      await handleManage();
      return;
    }

    try {
      console.log('🎯 [SUBSCRIPTION_SCREEN] Subscribe clicked:', { tier, priceId });
      const result = await subscribe({ tier, priceId });
      
      if (result === 'success') {
        await Promise.all([refresh(), refreshUser()]);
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
    if (!isAuthenticated) {
      router.replace('/login');
      return;
    }

    if (!isWalletReadyForSubscription) {
      Alert.alert(
        'Wallet reconnecting',
        'Reconnect your wallet before managing billing.'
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

    if (!isWalletReadyForSubscription) {
      Alert.alert(
        'Wallet reconnecting',
        'Reconnect your wallet before restoring purchases.'
      );
      return;
    }

    try {
      console.log('♻️ [SUBSCRIPTION_SCREEN] Restore purchases clicked');
      await restorePurchases();
      await Promise.all([refresh(), refreshUser()]);
      console.log('✅ [SUBSCRIPTION_SCREEN] Restore complete, subscription refreshed');
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION_SCREEN] Restore error:', err);
      Alert.alert('Restore Failed', err.message || 'Could not restore purchases');
    }
  };

  const manageLabel = shouldUseStripePortal
    ? 'Manage on Stripe'
    : isAppleSubscription
    ? 'Manage on Apple'
    : 'Manage Subscription';
  const isPendingActivation = Boolean(
    checking &&
      !hasPaidSubscription &&
      (subscription?.ui_state === 'pending_activation' ||
        subscription?.has_pending_update ||
        loading)
  );
  const pendingActivationStartedRef = useRef(false);

  useEffect(() => {
    if (isPendingActivation) {
      pendingActivationStartedRef.current = true;
      return;
    }

    if (pendingActivationStartedRef.current && hasPaidSubscription && !checking && !loading) {
      pendingActivationStartedRef.current = false;
      router.replace('/chat');
    }
  }, [checking, hasPaidSubscription, isPendingActivation, loading, router]);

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

  if (!hasResolvedAuth || (authLoading && !isAuthenticated)) {
    return <LoadingScreen />;
  }

  if (!isAuthenticated) {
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
          <Text style={[styles.title, { color: text }]}>Sign In to Continue</Text>
          <Text style={[styles.subtitle, { color: subtext }]}>
            Sign in to start a paid subscription and unlock chat.
          </Text>
          <View style={styles.connectButtonContainer}>
            <TouchableOpacity
              style={[styles.connectLoginButton, { backgroundColor: brandBlue }]}
              onPress={() => router.replace('/login')}
            >
              <Text style={styles.connectLoginButtonText}>Go to Login</Text>
            </TouchableOpacity>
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
          <Text style={[styles.title, { color: text }]}>
            {screenTitle}
          </Text>
          <Text style={[styles.subtitle, { color: subtext }]}>
            {screenSubtitle}
          </Text>
        </View>

        {showReconnectNotice && (
          <View style={[styles.providerNoticeCard, { borderColor: brandBlue, backgroundColor: card }]}>
            <Text style={[styles.providerNoticeTitle, { color: text }]}>
              Reconnecting wallet
            </Text>
            <Text style={[styles.providerNoticeText, { color: subtext }]}>
              Your Pryv session is active. Billing details are available below while wallet-based
              actions finish reconnecting.
            </Text>
          </View>
        )}

        {isPendingActivation && (
          <View style={[styles.statusLoading, { paddingTop: 0 }]}>
            <LottieLoading size={24} />
            <Text style={[styles.statusText, { color: subtext }]}>
              Activating subscription...
            </Text>
          </View>
        )}

        {stripeManagedAccount && (
          <View style={[styles.providerNoticeCard, { borderColor: brandBlue, backgroundColor: card }]}>
            <Text style={[styles.providerNoticeTitle, { color: text }]}>
              Stripe subscription detected
            </Text>
            <Text style={[styles.providerNoticeText, { color: subtext }]}>
              This account already has an active Stripe subscription. Use Stripe to manage billing
              or change plans.
            </Text>
          </View>
        )}

        <View style={[styles.privacyCard, { borderColor: brandBlue, backgroundColor: card }]}>
          <Text style={[styles.privacyTitle, { color: text }]}>Built for private work</Text>
          <Text style={[styles.privacyText, { color: subtext }]}>
            Private interaction with state-of-the-art models lets you harness cutting-edge intelligence for sensitive tasks while keeping your data confidential, removing 24 pieces of PII from text, images, and PDFs.
          </Text>
        </View>

        {/* Current Subscription Status */}
        {checking || isSubscriptionStatePending ? (
          <View style={styles.statusLoading}>
            <LottieLoading size={24} />
            <Text style={[styles.statusText, { color: subtext }]}>
              {isSubscriptionStatePending ? 'Refreshing subscription state...' : 'Checking subscription...'}
            </Text>
          </View>
        ) : hasPaidSubscription && subscription ? (
          <View style={[styles.statusCard, { backgroundColor: card, borderColor: '#10b981' }]}>
            <View style={styles.statusHeader}>
              <Text style={[styles.statusTitle, { color: text }]}>Active Subscription</Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{activePaidTier?.toUpperCase() ?? 'SUBSCRIBED'}</Text>
              </View>
            </View>
            <Text style={[styles.statusDetail, { color: subtext }]}>
              Status: {statusLabel}
            </Text>
            {subscriptionProvider && (
              <Text style={[styles.statusDetail, { color: subtext }]}>
                Provider: {isAppleSubscription ? 'Apple In-App Purchase' : 'Stripe'}
              </Text>
            )}
            {stripeManagedAccount && (
              <Text style={[styles.statusDetail, { color: subtext }]}>
                Billing updates, payment methods, and plan changes are managed in Stripe.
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
                style={[
                  styles.manageButton,
                  { backgroundColor: brandBlue },
                  (!isWalletReadyForSubscription || loading) && styles.actionButtonDisabled,
                ]}
                onPress={handleManage}
                disabled={loading || !isWalletReadyForSubscription}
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
                style={[
                  styles.restoreButton,
                  { borderColor: brandBlue },
                  (!isWalletReadyForSubscription || loading) && styles.actionButtonDisabled,
                ]}
                onPress={handleRestorePurchases}
                disabled={loading || !isWalletReadyForSubscription}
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
        {showPricingPlans && (
        <View style={styles.plansContainer}>
          {showAppleProductsUnavailable ? (
            <View style={[styles.providerNoticeCard, { borderColor: border, backgroundColor: card }]}>
              <Text style={[styles.providerNoticeTitle, { color: text }]}>
                Apple plans unavailable
              </Text>
              <Text style={[styles.providerNoticeText, { color: subtext }]}>
                Pryv could not load any backend-approved App Store subscriptions for this device.
                Pull to refresh or try again later.
              </Text>
            </View>
          ) : (
            pricingPlans.map((plan) => {
              const planAction = getSubscriptionPlanAction({
                activeTier: activePaidTier,
                hasPaidSubscription,
                isApplePurchasePlatform,
                planTier: plan.tier,
                provider: subscriptionProvider,
              });
              const resolvedPlanAction =
                !canStartNewSubscription && planAction.kind === 'subscribe'
                  ? {
                      kind: 'unavailable' as const,
                      label: 'Unavailable in this build',
                      disabled: true,
                    }
                  : planAction;

              return (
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
                  <Text style={[styles.planPrice, { color: brandBlue }]}>
                    {plan.formattedPrice}
                  </Text>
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

                  {resolvedPlanAction.kind === 'current' ||
                  resolvedPlanAction.kind === 'unavailable' ? (
                    <View
                      style={[
                        styles.planStatePill,
                        {
                          backgroundColor:
                            resolvedPlanAction.kind === 'current'
                              ? brandBlue
                              : 'transparent',
                          borderColor: brandBlue,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.planStateText,
                          {
                            color:
                              resolvedPlanAction.kind === 'current'
                                ? '#ffffff'
                                : brandBlue,
                          },
                        ]}
                      >
                        {resolvedPlanAction.label}
                      </Text>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={[
                        styles.subscribeButton,
                        { backgroundColor: brandBlue },
                        plan.popular && styles.subscribeButtonPopular,
                        (loading ||
                          !isWalletReadyForSubscription ||
                          resolvedPlanAction.disabled) &&
                          styles.subscribeButtonDisabled,
                      ]}
                      onPress={() => {
                        if (resolvedPlanAction.kind === 'manage') {
                          void handleManage();
                          return;
                        }
                        void handleSubscribe(plan.tier, plan.stripePriceId);
                      }}
                      disabled={
                        loading ||
                        !isWalletReadyForSubscription ||
                        resolvedPlanAction.disabled
                      }
                    >
                      {loading ? (
                        <LottieLoading size={28} />
                      ) : (
                        <Text style={styles.subscribeButtonText}>
                          {resolvedPlanAction.label}
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              );
            })
          )}
        </View>
        )}

        {canRestore && showPricingPlans && (
          <TouchableOpacity
            style={[
              styles.restoreButton,
              { borderColor: brandBlue, marginHorizontal: 16, marginTop: 8 },
              (!isWalletReadyForSubscription || loading) && styles.actionButtonDisabled,
            ]}
            onPress={handleRestorePurchases}
            disabled={loading || !isWalletReadyForSubscription}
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

        {/* Help Text */}
        <View style={styles.helpContainer}>
          <Text style={[styles.helpText, { color: subtext }]}>
            {hasRetryableAppleVerificationError
              ? 'Apple finished the purchase flow, but Pryv could not confirm it with the server yet. Refresh after a moment or use Restore Purchases to replay the transaction.'
              : isSubscriptionStatePending
              ? 'We are refreshing your billing state before showing Apple purchase options.'
              : stripeManagedAccount
              ? 'Use the Stripe portal to manage billing for this account.'
              : subscriptionUnavailableInThisBuild
              ? 'New subscriptions are disabled in this build. Existing Stripe subscribers can still manage billing from the app.'
              : isAppleSubscription && hasPaidSubscription
              ? 'This subscription is managed through Apple subscription settings.'
              : canRestore
              ? 'Already subscribed with this Apple ID? Restore purchases above. Existing web Stripe subscribers should see Stripe management instead of Apple checkout.'
              : 'Chat access is available only with an active paid subscription.'}
          </Text>
        </View>

        <View style={[styles.legalContainer, { borderColor: border }]}>
          <Text style={[styles.legalHeading, { color: text }]}>Legal & Compliance</Text>
          <Text style={[styles.legalDescription, { color: subtext }]}>
            By subscribing you agree to the Pryv Terms of Use and Privacy Policy. Review them any
            time:
          </Text>
          <View style={styles.legalLinks}>
            <TouchableOpacity onPress={() => handleOpenLink(TERMS_OF_USE_URL)}>
              <Text style={[styles.legalLink, { color: brandBlue }]}>Terms of Use</Text>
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
  connectLoginButton: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectLoginButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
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
  planStatePill: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  planStateText: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  subscribeButtonPopular: {
    backgroundColor: '#2563eb',
  },
  subscribeButtonDisabled: {
    backgroundColor: '#9ca3af',
  },
  actionButtonDisabled: {
    opacity: 0.6,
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
  providerNoticeCard: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
  },
  providerNoticeTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  providerNoticeText: {
    fontSize: 14,
    lineHeight: 20,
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
