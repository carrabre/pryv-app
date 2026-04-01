/**
 * Subscription Screen
 * Complete UI for viewing pricing plans, subscribing, and managing subscriptions
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  RefreshControl,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useAccount } from '@/providers/AccountProvider';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { SubscriptionDiagnostics } from '@/hooks/useSubscription';
import { LottieLoading } from '@/components/LottieLoading';
import { LoadingScreen } from '@/components/LoadingScreen';
import { formatHumanDate } from '@/utils/time';
import {
  APPLE_IAP_ENABLED,
  APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  isExistingSubscriptionErrorMessage,
  STRIPE_CHECKOUT_ENABLED,
  resolveSubscriptionPurchasePlatform,
  type Tier,
} from '@/subscriptions/constants';
import {
  getAppleCancellationNoticeDetails,
  getAppleLifecycleNotice,
  getEntitlementLifecycleStatus,
  getEntitlementManagement,
  getEntitlementProvider,
  getPendingEntitlementChange,
  getEntitlementRenewalDetails,
  getEntitlementStatusLabel,
  getEntitlementTier,
  hasVisibleAppleEntitlementState,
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
const DIAGNOSTIC_KEY_LABELS: Record<string, string> = {
  hookEnabled: 'Hook enabled',
  shouldEnable: 'Apple flow enabled',
  canUseApplePurchaseFlow: 'Apple purchase flow',
  appleEnvironment: 'Apple verify environment',
  appleEnvironmentIsExplicit: 'Apple environment explicit',
  hasUserId: 'Has user ID',
  hasWalletAddress: 'Wallet connected',
  hasSignMessage: 'Wallet signing ready',
  storeKitConnection: 'StoreKit connection',
  storeKitReady: 'StoreKit ready',
  purchaseListenersReady: 'Purchase listeners ready',
  purchasePhase: 'Purchase phase',
  hasResolvedAppleProductIds: 'Resolved product IDs',
  approvedProductCount: 'Approved product count',
  approvedProductIds: 'Approved product IDs',
  loadedProductCount: 'Loaded App Store products',
  loadedProductIds: 'Loaded product IDs',
  transactionEnvironment: 'Transaction environment',
  hasAppAccountToken: 'Has appAccountToken',
  loading: 'Hook loading',
  checking: 'Hook checking',
  hasSubscription: 'Has subscription',
  subscriptionProvider: 'Subscription provider',
  subscriptionStatus: 'Subscription status',
  requestedEnvironment: 'Requested environment',
  detectedEnvironment: 'Detected transaction environment',
  retriedEnvironment: 'Retried environment',
  attemptedEnvironments: 'Verification attempts',
  environmentConfigError: 'Environment config error',
  billingConfigError: 'Billing config error',
  lastError: 'Last error',
};

const formatDiagnosticLabel = (key: string) =>
  DIAGNOSTIC_KEY_LABELS[key] ??
  key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (value) => value.toUpperCase());

const formatDiagnosticValue = (value: unknown) => {
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  if (value === null || value === undefined || value === '') {
    return 'N/A';
  }

  return String(value);
};

const formatDiagnosticDetails = (details?: Record<string, unknown>) => {
  if (!details) {
    return null;
  }

  const parts = Object.entries(details).map(
    ([key, value]) => `${formatDiagnosticLabel(key)}: ${formatDiagnosticValue(value)}`
  );

  return parts.length > 0 ? parts.join(' • ') : null;
};

const formatDiagnosticTimestamp = (timestamp: number) =>
  new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

const formatTierName = (tier?: string | null) => {
  const normalizedTier = String(tier ?? '').trim().toLowerCase();
  if (normalizedTier === 'basic') {
    return 'Basic';
  }
  if (normalizedTier === 'pro') {
    return 'Pro';
  }
  return 'your next';
};

const buildDiagnosticsClipboardText = (diagnostics: SubscriptionDiagnostics) => {
  const summaryLines = Object.entries(diagnostics.summary).map(
    ([key, value]) => `${formatDiagnosticLabel(key)}: ${formatDiagnosticValue(value)}`
  );
  const eventLines = diagnostics.events.map((event) => {
    const details = formatDiagnosticDetails(event.details);
    return [
      `[${formatDiagnosticTimestamp(event.timestamp)}] ${event.level.toUpperCase()} ${event.scope}: ${event.message}`,
      details ? `  ${details}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  });

  return ['Apple IAP Diagnostics', '', 'Summary', ...summaryLines, '', 'Events', ...eventLines].join(
    '\n'
  );
};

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
    restorePurchases,
    provider,
    productCatalog,
    diagnostics,
  } = useSubscriptionContext();
  const latestBillingErrorRef = useRef(error);
  latestBillingErrorRef.current = error;
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);

  const hasPaidSubscription = hasPaidEntitlement(subscription);
  const subscriptionProvider =
    getEntitlementProvider(subscription) ??
    (provider === 'apple' || provider === 'stripe' ? provider : undefined);
  const isAppleSubscription = subscriptionProvider === 'apple';
  const hasStripeSubscription =
    hasPaidSubscription && subscriptionProvider === 'stripe';
  const appleLifecycleStatus = getEntitlementLifecycleStatus(subscription);
  const hasVisibleAppleLifecycle =
    isAppleSubscription && hasVisibleAppleEntitlementState(subscription);
  const renewalDetails = getEntitlementRenewalDetails(subscription);
  const appleCancellationNotice = getAppleCancellationNoticeDetails(subscription);
  const appleLifecycleNotice = getAppleLifecycleNotice(subscription);
  const entitlementManagement = getEntitlementManagement(subscription);
  const pendingChange = getPendingEntitlementChange(subscription);
  const periodEndLabel = formatHumanDate(renewalDetails.primaryTimestamp);
  const cancellationDateLabel = formatHumanDate(renewalDetails.cancellationTimestamp);
  const statusLabel = getEntitlementStatusLabel(subscription);
  const hasSessionContext = Boolean(userHash);
  const isWalletReadyForSubscription = Boolean(account?.address) && canSignAuthenticatedRequests;
  const shouldUseStripePortal = hasStripeSubscription && hasSessionContext;
  const stripeManagedAccount = hasStripeSubscription && shouldUseStripePortal;
  const canManageAppleSubscription =
    isAppleSubscription && Boolean(entitlementManagement?.canManage);
  const isSubscriptionStatePending =
    isAuthenticated &&
    hasSessionContext &&
    !hasPaidSubscription &&
    (!isWalletReadyForSubscription || checking);
  const showReconnectNotice = isAuthenticated && !isWalletReadyForSubscription;
  const isAppleSubscriptionEndingSoon =
    isAppleSubscription && isEntitlementEndingSoon(subscription);
  const showPeriodEndLabel =
    Boolean(subscription) &&
    (hasPaidSubscription || hasVisibleAppleLifecycle) &&
    Boolean(renewalDetails.primaryLabel) &&
    Boolean(periodEndLabel);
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
  const shouldDescribeApplePurchaseFlow =
    isApplePurchasePlatform && !hasStripeSubscription;
  const canResubscribeAppleLifecycle =
    isAppleSubscription &&
    (appleLifecycleStatus === 'EXPIRED' ||
      appleLifecycleStatus === 'REVOKED' ||
      appleLifecycleStatus === 'REFUNDED');
  const shouldSuppressApplePurchasePlans =
    isAppleSubscription &&
    hasVisibleAppleLifecycle &&
    !canResubscribeAppleLifecycle;
  const showPricingPlans =
    !hasPaidSubscription &&
    !isSubscriptionStatePending &&
    !shouldSuppressApplePurchasePlans;
  const canRestorePurchases =
    isApplePurchasePlatform && typeof restorePurchases === 'function';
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
    (error === APPLE_PURCHASE_SYNC_PENDING_MESSAGE ||
      error.toLowerCase().includes('server verification is temporarily unavailable'));
  const shouldShowAppleManageRecovery =
    isApplePurchasePlatform &&
    !hasPaidSubscription &&
    !hasStripeSubscription &&
    Boolean(error);
  const showSubscriptionStatusCard =
    Boolean(subscription) && (hasPaidSubscription || hasVisibleAppleLifecycle);
  const appleCancellationNoticeLabel = formatHumanDate(
    appleCancellationNotice?.accessUntilTimestamp
  );
  const appleCancellationNoticeBody = appleCancellationNoticeLabel
    ? `Your Apple subscription has been canceled. Access continues until ${appleCancellationNoticeLabel}.`
    : 'Your Apple subscription has been canceled. Access continues through the end of the current billing period.';
  const pendingChangeDateLabel = formatHumanDate(pendingChange?.effectiveAt);
  const pendingChangeNoticeBody = pendingChange?.toTier
    ? pendingChangeDateLabel
      ? `Your ${formatTierName(activePaidTier)} plan stays active until ${pendingChangeDateLabel}. Apple will switch you to ${formatTierName(pendingChange.toTier)} on that date.`
      : `Apple scheduled a switch from ${formatTierName(activePaidTier)} to ${formatTierName(pendingChange.toTier)}.`
    : null;
  const showAppleDiagnostics =
    Platform.OS === 'ios' &&
    Boolean(diagnostics) &&
    (isApplePurchasePlatform || subscriptionProvider === 'apple');
  const diagnosticSummaryEntries = useMemo(
    () =>
      Object.entries(diagnostics?.summary ?? {}).filter(
        ([, value]) => value !== null && value !== undefined && value !== ''
      ),
    [diagnostics]
  );
  const recentDiagnosticEvents = useMemo(
    () => diagnostics?.events.slice(-10).reverse() ?? [],
    [diagnostics]
  );
  const screenTitle = isSubscriptionStatePending
    ? 'Checking Your Subscription'
    : stripeManagedAccount
    ? 'Manage Your Subscription'
    : hasVisibleAppleLifecycle
    ? 'Your Subscription'
    : hasPaidSubscription
    ? 'Your Subscription'
    : subscriptionUnavailableInThisBuild
    ? 'Subscriptions Unavailable'
    : shouldDescribeApplePurchaseFlow
    ? 'Purchase an Apple Plan'
    : 'Purchase a Paid Plan';
  const screenSubtitle = isSubscriptionStatePending
    ? 'We are reconnecting your wallet to refresh billing state before showing purchase or management options.'
    : stripeManagedAccount
    ? 'This account is billed through Stripe. Use the billing portal to change plans, update payment details, or cancel.'
    : isAppleSubscription && hasVisibleAppleLifecycle
    ? 'This account is billed through Apple. Open Apple subscription settings to manage renewals or cancellation.'
    : subscriptionUnavailableInThisBuild
    ? 'New subscriptions are disabled in this build. Existing Stripe subscribers can still manage billing from the app.'
    : shouldDescribeApplePurchaseFlow
    ? 'New iPhone subscriptions use Apple In-App Purchase. If this account already has a web Stripe subscription, the app will unlock automatically instead of offering Apple checkout.'
    : 'Pryv is paid-only. Purchase a plan to unlock chat access.';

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
          'Thank you for purchasing. Your subscription will be active shortly.',
          [{ text: 'OK' }]
        );
      } else if (result === 'error') {
        Alert.alert(
          'Purchase Not Confirmed',
          latestBillingErrorRef.current || APPLE_PURCHASE_SYNC_PENDING_MESSAGE
        );
      } else if (result === 'cancelled') {
        console.log('⚠️ [SUBSCRIPTION_SCREEN] User cancelled checkout');
      }
    } catch (err: any) {
      console.error('❌ [SUBSCRIPTION_SCREEN] Subscribe error:', err);
      const message = err?.message || 'Failed to subscribe';
      Alert.alert(
        isExistingSubscriptionErrorMessage(message)
          ? 'Subscription already active'
          : 'Error',
        message
      );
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

  const handleExplicitRefresh = useCallback(async () => {
    setIsPullRefreshing(true);
    try {
      if (canRestorePurchases && restorePurchases) {
        try {
          await restorePurchases();
        } catch {
          // Fall through to a direct status refresh so the screen can still recover.
        }
      }

      await Promise.allSettled([refresh({ live: true }), refreshUser()]);
    } finally {
      setIsPullRefreshing(false);
    }
  }, [canRestorePurchases, refresh, refreshUser, restorePurchases]);

  const manageLabel = shouldUseStripePortal
    ? 'Manage on Stripe'
    : isAppleSubscription
    ? entitlementManagement?.label ?? 'Manage on Apple'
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

  const handleCopyDiagnostics = useCallback(async () => {
    if (!diagnostics) {
      return;
    }

    try {
      await Clipboard.setStringAsync(buildDiagnosticsClipboardText(diagnostics));
      Alert.alert(
        'Diagnostics copied',
        'Apple IAP diagnostics were copied to your clipboard.'
      );
    } catch (err: any) {
      Alert.alert(
        'Copy failed',
        err?.message || 'Unable to copy diagnostics right now.'
      );
    }
  }, [diagnostics]);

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

      <ScrollView
        style={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isPullRefreshing}
            onRefresh={() => {
              void handleExplicitRefresh();
            }}
            tintColor={brandBlue}
          />
        }
      >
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
        ) : showSubscriptionStatusCard ? (
          <>
            {isAppleSubscriptionEndingSoon && appleCancellationNotice ? (
              <View style={[styles.providerNoticeCard, { borderColor: brandBlue, backgroundColor: card }]}>
                <Text style={[styles.providerNoticeTitle, { color: text }]}>
                  {appleCancellationNotice.title}
                </Text>
                <Text style={[styles.providerNoticeText, { color: subtext }]}>
                  {appleCancellationNoticeBody}
                </Text>
              </View>
            ) : null}

            {!isAppleSubscriptionEndingSoon && appleLifecycleNotice ? (
              <View style={[styles.providerNoticeCard, { borderColor: brandBlue, backgroundColor: card }]}>
                <Text style={[styles.providerNoticeTitle, { color: text }]}>
                  {appleLifecycleNotice.title}
                </Text>
                <Text style={[styles.providerNoticeText, { color: subtext }]}>
                  {appleLifecycleNotice.body}
                </Text>
              </View>
            ) : null}

            {isAppleSubscription && pendingChangeNoticeBody ? (
              <View style={[styles.providerNoticeCard, { borderColor: brandBlue, backgroundColor: card }]}>
                <Text style={[styles.providerNoticeTitle, { color: text }]}>
                  Scheduled plan change
                </Text>
                <Text style={[styles.providerNoticeText, { color: subtext }]}>
                  {pendingChangeNoticeBody}
                </Text>
              </View>
            ) : null}

            <View style={[styles.statusCard, { backgroundColor: card, borderColor: border }]}>
            <View style={styles.currentPlanRow}>
              <Text style={[styles.detailLabel, { color: subtext }]}>Current Plan</Text>
              <View style={styles.planChipRow}>
                <View
                  style={[
                    styles.planChip,
                    {
                      backgroundColor: activePaidTier === 'basic' ? brandBlue : background,
                      borderColor: activePaidTier === 'basic' ? brandBlue : border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.planChipText,
                      { color: activePaidTier === 'basic' ? '#FFFFFF' : text },
                    ]}
                  >
                    Basic
                  </Text>
                </View>
                <View
                  style={[
                    styles.planChip,
                    {
                      backgroundColor: activePaidTier === 'pro' ? brandBlue : background,
                      borderColor: activePaidTier === 'pro' ? brandBlue : border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.planChipText,
                      { color: activePaidTier === 'pro' ? '#FFFFFF' : text },
                    ]}
                  >
                    Pro
                  </Text>
                </View>
              </View>
            </View>
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: subtext }]}>Status</Text>
              <Text style={[styles.detailValue, { color: text }]}>{statusLabel}</Text>
            </View>
            {subscriptionProvider ? (
              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: subtext }]}>Provider</Text>
                <Text style={[styles.detailValue, { color: text }]}>
                  {isAppleSubscription ? 'Apple' : 'Stripe'}
                </Text>
              </View>
            ) : null}
            {showPeriodEndLabel ? (
              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: subtext }]}>
                  {renewalDetails.primaryLabel}
                </Text>
                <Text style={[styles.detailValue, { color: text }]}>{periodEndLabel}</Text>
              </View>
            ) : null}
            {cancellationDateLabel ? (
              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: subtext }]}>Cancels on</Text>
                <Text style={[styles.detailValue, { color: text }]}>{cancellationDateLabel}</Text>
              </View>
            ) : null}
            {stripeManagedAccount ? (
              <Text style={[styles.statusDetail, { color: subtext }]}>
                Billing updates, payment methods, and plan changes are managed in Stripe.
              </Text>
            ) : null}
            {(shouldUseStripePortal || canManageAppleSubscription || shouldShowAppleManageRecovery) && (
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
            </View>
          </>
        ) : null}

        {/* Error Display */}
        {error && (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {showAppleDiagnostics && diagnostics && (
          <View style={[styles.diagnosticsCard, { backgroundColor: card, borderColor: border }]}>
            <View style={styles.diagnosticsHeader}>
              <View style={styles.diagnosticsHeaderCopy}>
                <Text style={[styles.diagnosticsTitle, { color: text }]}>
                  Apple IAP Diagnostics
                </Text>
                <Text style={[styles.diagnosticsSubtitle, { color: subtext }]}>
                  Live state plus the most recent StoreKit and verification events.
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.diagnosticsCopyButton, { borderColor: brandBlue }]}
                onPress={() => {
                  void handleCopyDiagnostics();
                }}
              >
                <Text style={[styles.diagnosticsCopyButtonText, { color: brandBlue }]}>
                  Copy Log
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.diagnosticsSummaryList}>
              {diagnosticSummaryEntries.map(([key, value]) => (
                <View
                  key={key}
                  style={[styles.diagnosticsSummaryRow, { borderBottomColor: border }]}
                >
                  <Text style={[styles.diagnosticsSummaryLabel, { color: subtext }]}>
                    {formatDiagnosticLabel(key)}
                  </Text>
                  <Text style={[styles.diagnosticsSummaryValue, { color: text }]}>
                    {formatDiagnosticValue(value)}
                  </Text>
                </View>
              ))}
            </View>

            <View style={styles.diagnosticsEventsSection}>
              <Text style={[styles.diagnosticsEventsTitle, { color: text }]}>
                Recent Events
              </Text>
              {recentDiagnosticEvents.length === 0 ? (
                <Text style={[styles.diagnosticsEmptyText, { color: subtext }]}>
                  Waiting for Apple IAP activity.
                </Text>
              ) : (
                recentDiagnosticEvents.map((event) => {
                  const levelColor =
                    event.level === 'error'
                      ? '#ef4444'
                      : event.level === 'warn'
                      ? '#f59e0b'
                      : '#2563eb';
                  const detailText = formatDiagnosticDetails(event.details);

                  return (
                    <View
                      key={event.id}
                      style={[styles.diagnosticsEventRow, { borderColor: border }]}
                    >
                      <View style={styles.diagnosticsEventHeader}>
                        <Text style={[styles.diagnosticsEventTime, { color: subtext }]}>
                          {formatDiagnosticTimestamp(event.timestamp)}
                        </Text>
                        <View
                          style={[
                            styles.diagnosticsLevelBadge,
                            { backgroundColor: `${levelColor}1A`, borderColor: levelColor },
                          ]}
                        >
                          <Text style={[styles.diagnosticsLevelText, { color: levelColor }]}>
                            {event.level.toUpperCase()}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.diagnosticsEventMessage, { color: text }]}>
                        {event.message}
                      </Text>
                      <Text style={[styles.diagnosticsEventScope, { color: subtext }]}>
                        {event.scope}
                      </Text>
                      {detailText && (
                        <Text style={[styles.diagnosticsEventDetails, { color: subtext }]}>
                          {detailText}
                        </Text>
                      )}
                    </View>
                  );
                })
              )}
            </View>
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

        {shouldShowAppleManageRecovery && (
          <View style={styles.recoveryActions}>
            {shouldShowAppleManageRecovery ? (
              <TouchableOpacity
                style={[
                  styles.manageButton,
                  { backgroundColor: brandBlue, marginHorizontal: 16, marginTop: 8 },
                  (!isWalletReadyForSubscription || loading) && styles.actionButtonDisabled,
                ]}
                onPress={handleManage}
                disabled={loading || !isWalletReadyForSubscription}
              >
                {loading ? (
                  <LottieLoading size={24} />
                ) : (
                  <Text style={styles.manageButtonText}>Manage on Apple</Text>
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        )}

        {/* Help Text */}
        <View style={styles.helpContainer}>
          <Text style={[styles.helpText, { color: subtext }]}>
            {hasRetryableAppleVerificationError
              ? APPLE_PURCHASE_SYNC_PENDING_MESSAGE
              : isSubscriptionStatePending
              ? 'We are refreshing your billing state before showing Apple purchase options.'
              : stripeManagedAccount
              ? 'Use the Stripe portal to manage billing for this account.'
              : subscriptionUnavailableInThisBuild
              ? 'New subscriptions are disabled in this build. Existing Stripe subscribers can still manage billing from the app.'
              : isAppleSubscription && hasPaidSubscription
              ? 'This subscription is managed through Apple subscription settings.'
              : shouldDescribeApplePurchaseFlow
              ? 'Already subscribed with this Apple ID? Pull to refresh in a moment. Existing web Stripe subscribers should see Stripe management instead of Apple checkout.'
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
    paddingTop: 10,
    paddingBottom: 8,
  },
  backButton: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  content: {
    flex: 1,
  },
  headerSection: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    alignItems: 'flex-start',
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
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 6,
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  statusCard: {
    margin: 16,
    padding: 18,
    borderRadius: 20,
    borderWidth: 1,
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
  currentPlanRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  planChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  planChip: {
    minWidth: 76,
    minHeight: 28,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  planChipText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  detailLabel: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  detailValue: {
    fontSize: 14,
    fontWeight: '500',
    letterSpacing: -0.2,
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
    lineHeight: 20,
  },
  manageButton: {
    marginTop: 16,
    minHeight: 56,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recoveryActions: {
    marginTop: 8,
  },
  manageButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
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
  diagnosticsCard: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    gap: 16,
  },
  diagnosticsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  diagnosticsHeaderCopy: {
    flex: 1,
    gap: 4,
  },
  diagnosticsTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  diagnosticsSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  diagnosticsCopyButton: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  diagnosticsCopyButtonText: {
    fontSize: 12,
    fontWeight: '700',
  },
  diagnosticsSummaryList: {
    gap: 10,
  },
  diagnosticsSummaryRow: {
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  diagnosticsSummaryLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  diagnosticsSummaryValue: {
    fontSize: 13,
    lineHeight: 18,
  },
  diagnosticsEventsSection: {
    gap: 10,
  },
  diagnosticsEventsTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  diagnosticsEmptyText: {
    fontSize: 13,
    lineHeight: 18,
  },
  diagnosticsEventRow: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    gap: 6,
  },
  diagnosticsEventHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  diagnosticsEventTime: {
    fontSize: 12,
    fontWeight: '600',
  },
  diagnosticsLevelBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  diagnosticsLevelText: {
    fontSize: 10,
    fontWeight: '700',
  },
  diagnosticsEventMessage: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
  },
  diagnosticsEventScope: {
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  diagnosticsEventDetails: {
    fontSize: 12,
    lineHeight: 18,
  },
  plansContainer: {
    padding: 16,
    gap: 16,
  },
  planCard: {
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
  },
  planCardPopular: {
    borderColor: '#5CBEFE',
  },
  popularBadge: {
    position: 'absolute',
    top: -12,
    alignSelf: 'center',
    backgroundColor: '#5CBEFE',
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 999,
  },
  popularText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  planName: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
    letterSpacing: -0.4,
  },
  planSubtitle: {
    fontSize: 14,
    marginBottom: 6,
    lineHeight: 20,
  },
  planPrice: {
    fontSize: 28,
    fontWeight: '700',
    marginBottom: 18,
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
    fontSize: 14,
    flex: 1,
    lineHeight: 20,
  },
  subscribeButton: {
    minHeight: 56,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planStatePill: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 22,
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
    fontSize: 14,
    fontWeight: '700',
  },
  helpContainer: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    alignItems: 'flex-start',
    gap: 8,
  },
  privacyCard: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
  },
  providerNoticeCard: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 16,
    borderRadius: 20,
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
    lineHeight: 20,
  },
  legalContainer: {
    marginHorizontal: 16,
    marginTop: 8,
    padding: 16,
    borderRadius: 20,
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
    flexDirection: 'row',
    gap: 20,
    flexWrap: 'wrap',
  },
  legalLink: {
    fontSize: 14,
    fontWeight: '600',
  },
});
