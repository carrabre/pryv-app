/**
 * Manage Screen
 * Account settings, subscription, and preferences
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Alert,
  Modal,
  Pressable,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Toast from 'react-native-toast-message';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useTheme, ThemeMode } from '@/providers/ThemeProvider';
import { Button } from '@/components/ui/Button';
import { LogOutIcon, ChevronDownIcon, SunIcon, MoonIcon, MonitorIcon, CheckIcon, RefreshIcon, CopyIcon } from '@/components/icons';
import { calculateUsagePercentage } from '@/utils/api';
import { LottieLoading } from '@/components/LottieLoading';
import { RewardsCard } from '@/components/RewardsCard';
import { formatHumanDate } from '@/utils/time';
import { DeleteAccountButton } from '@/components/DeleteAccountButton';
import { hapticLight } from '@/utils/haptics';
import { DIAGNOSTICS_ENABLED, diagClear, diagGetNdjson } from '@/utils/diagnostics';

type SectionKey = 'subscription' | 'preferences' | 'rewards' | 'account';

export default function ManageScreen() {
  const router = useRouter();
  const {
    account,
    user,
    userHash,
    walletAddressDisplayString,
    refreshUser,
    logout,
  } = useAccount();
  const explorerBaseUrl = 'https://explorer.appchain.xyz';
  const pryvSiteUrl = 'https://pryv.ai';
  const pryvDisplayHost = pryvSiteUrl.replace(/^https?:\/\//, '');
  const telegramSupportUrl = 'https://t.me/+8ooW6L1oXElmNTMx';
  const privacyPolicyUrl = 'https://www.pryv.ai/privacy-policy';
  const termsOfUseUrl = 'https://www.pryv.ai/terms-of-use';
  const explorerUrl = account?.address ? `${explorerBaseUrl}/address/${account.address}` : explorerBaseUrl;
  // Use global subscription context - data is already prefetched at app level
  const {
    status: subscriptionStatus,
    refresh,
    checking,
    manageSubscription,
    restorePurchases,
  } = useSubscriptionContext();
  const { themeMode, setThemeMode } = useTheme();
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    subscription: true,
    preferences: false,
    rewards: false,
    account: false,
  });

  // Refresh user data on mount so dashboard reflects latest state without auto-triggering the refresh CTA
  useEffect(() => {
    if (!account || !userHash) {
      return;
    }

    console.log('📊 [MANAGE] Component mounted, refreshing user data');
    (async () => {
      try {
        await refreshUser();
        console.log('✅ [MANAGE] Initial user data load complete');
      } catch (error) {
        console.error('❌ [MANAGE] Error refreshing initial user data:', error);
      }
    })();
  }, [account, userHash, refreshUser]);

  const capitalize = (value?: string) =>
    value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : '';

  // Normalize entitlement/provider
  const normalizedProvider = subscriptionStatus.provider?.toLowerCase();
  const entitlementProvider =
    normalizedProvider === 'apple' || normalizedProvider === 'stripe'
      ? normalizedProvider
      : undefined;
  const appleEntitlementDetected = entitlementProvider === 'apple';

  const entitlementTier = subscriptionStatus.tier;
  const entitlementStatus = subscriptionStatus.status;
  const hasActiveEntitlement =
    subscriptionStatus.hasSubscription &&
    entitlementProvider &&
    (entitlementStatus === 'active' ||
      entitlementStatus === 'trialing' ||
      !entitlementStatus);

  const effectiveTier =
    (hasActiveEntitlement && entitlementTier) ||
    user?.tier ||
    'free';

  // Merge subscription status with user data for usage numbers; tier is from effectiveTier
  const usageData = React.useMemo(
    () => ({
      tier: effectiveTier,
      isActive: subscriptionStatus.isActive,
      usdLeftInPeriod: user?.usdLeftInPeriod ?? subscriptionStatus.usdLeftInPeriod,
      usdSpentInPeriod: user?.usdSpentInPeriod ?? subscriptionStatus.usdSpentInPeriod,
      maxUsdSpent: user?.maxUsdSpent ?? subscriptionStatus.maxUsdSpent,
    }),
    [subscriptionStatus, user, effectiveTier]
  );

  const cancellationScheduled = Boolean(
    subscriptionStatus.cancelAtPeriodEnd ?? subscriptionStatus.cancel_at_period_end ?? false
  );
  const cancellationDateLabel = formatHumanDate(
    subscriptionStatus.cancelAt ?? subscriptionStatus.cancel_at
  );
  const periodEndLabel = formatHumanDate(subscriptionStatus.periodEnd);
  const billingLabel = cancellationScheduled ? 'Access until' : 'Renews';
  const statusLabel = cancellationScheduled
    ? 'Cancelling at period end'
    : capitalize(subscriptionStatus.status) ||
      (subscriptionStatus.hasSubscription ? 'Active' : 'Free plan');
  const providerLabel = appleEntitlementDetected
    ? 'Apple In-App Purchase'
    : entitlementProvider === 'stripe'
    ? 'Stripe'
    : 'Not subscribed';
  const manageCtaLabel = appleEntitlementDetected ? 'Manage on Apple' : 'Manage Subscription';
  // Temporarily hide Restore Purchases to avoid duplicate rewards issuances.
  const showRestorePurchases = false;
  const needsAppleRestoreNotice = appleEntitlementDetected && usageData.tier === 'free';
  const showManageButton = appleEntitlementDetected || usageData.tier !== 'free';
  const showBillingRow =
    Boolean(periodEndLabel) && (!appleEntitlementDetected || cancellationScheduled);

  // Debug logging for usage data
  React.useEffect(() => {
    const planChangedAt =
      (subscriptionStatus as any).planChangedAt ??
      (subscriptionStatus as any).plan_changed_at;
    console.log('📊 [SETTINGS] Usage Data:', {
      tier: usageData.tier,
      usdLeftInPeriod: usageData.usdLeftInPeriod,
      usdSpentInPeriod: usageData.usdSpentInPeriod,
      maxUsdSpent: usageData.maxUsdSpent,
      hasMaxLimit: typeof usageData.maxUsdSpent === 'number' && usageData.maxUsdSpent > 0,
      userTier: user?.tier,
      entitlementTier: subscriptionStatus.tier,
      entitlementProvider: subscriptionStatus.provider,
      entitlementStatus,
      hasActiveEntitlement,
      appleEntitlementDetected,
      needsAppleRestoreNotice,
      subscriptionUpdatedAt: subscriptionStatus.updatedAt,
      planChangedAt,
    });
  }, [usageData, hasActiveEntitlement, entitlementStatus, subscriptionStatus.updatedAt, user?.tier, subscriptionStatus]);

  // Warn when backend user tier and entitlement disagree, to aid backend sync
  React.useEffect(() => {
    const planChangedAt =
      (subscriptionStatus as any).planChangedAt ??
      (subscriptionStatus as any).plan_changed_at;
    if (!hasActiveEntitlement || !entitlementTier) {
      return;
    }
    if (user?.tier && user.tier !== entitlementTier) {
      console.warn('[SETTINGS] Tier mismatch: entitlement vs user payload', {
        userTier: user.tier,
        entitlementTier,
        entitlementProvider,
        entitlementStatus,
        subscriptionUpdatedAt: subscriptionStatus.updatedAt,
        planChangedAt,
        message:
          'Backend should reconcile user.tier with entitlement to avoid UI divergence.',
      });
    }
  }, [
    hasActiveEntitlement,
    entitlementTier,
    entitlementProvider,
    entitlementStatus,
    subscriptionStatus.updatedAt,
    user?.tier,
    subscriptionStatus,
  ]);

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const brandBlue = useThemeColor({}, 'brandBlue');

  const openExternalUrl = useCallback(
    async (
      url: string,
      messages?: { unavailable?: string; failure?: string }
    ) => {
      try {
        const supported = await Linking.canOpenURL(url);
        if (!supported) {
          Alert.alert(
            'Unavailable',
            messages?.unavailable ?? 'Unable to open this link.'
          );
          return;
        }
        await Linking.openURL(url);
      } catch (error) {
        console.error('❌ [MANAGE] Error opening link:', error);
        Alert.alert('Error', messages?.failure ?? 'Failed to open link.');
      }
    },
    []
  );

  const copyLinkToClipboard = useCallback(
    async (label: string, value: string) => {
      try {
        await Clipboard.setStringAsync(value);
        const preview = value.length > 60 ? `${value.slice(0, 57)}…` : value;
        Toast.show({
          type: 'success',
          text1: `${label || 'Link'} copied`,
          text2: preview,
          position: 'bottom',
          visibilityTime: 2000,
        });
      } catch (error) {
        console.error('❌ [MANAGE] Failed to copy link:', error);
        Alert.alert('Copy failed', 'Unable to copy link to clipboard right now.');
      }
    },
    []
  );

  const handleCopyDiagnostics = useCallback(async () => {
    if (!DIAGNOSTICS_ENABLED) {
      Alert.alert('Unavailable', 'Diagnostics are disabled in this build.');
      return;
    }
    try {
      const ndjson = await diagGetNdjson();
      const header = `Pryv Diagnostics (no prompt text / no PII)\nGenerated: ${new Date().toISOString()}\n\n`;
      await Clipboard.setStringAsync(`${header}${ndjson}\n`);
      Toast.show({
        type: 'success',
        text1: 'Diagnostics copied',
        text2: 'Paste into Telegram/support chat.',
        position: 'bottom',
        visibilityTime: 2500,
      });
    } catch (error) {
      console.error('❌ [MANAGE] Failed to copy diagnostics:', error);
      Alert.alert('Copy failed', 'Unable to copy diagnostics right now.');
    }
  }, []);

  const handleClearDiagnostics = useCallback(() => {
    if (!DIAGNOSTICS_ENABLED) {
      Alert.alert('Unavailable', 'Diagnostics are disabled in this build.');
      return;
    }
    Alert.alert('Clear diagnostics?', 'This removes the on-device diagnostics timeline.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          await diagClear();
          Toast.show({
            type: 'success',
            text1: 'Diagnostics cleared',
            position: 'bottom',
            visibilityTime: 1500,
          });
        },
      },
    ]);
  }, []);

  const handleViewDiagnostics = useCallback(() => {
    if (!DIAGNOSTICS_ENABLED) {
      Alert.alert('Unavailable', 'Diagnostics are disabled in this build.');
      return;
    }
    hapticLight();
    router.push('/diagnostics' as any);
  }, [router]);

  const performLogout = useCallback(async () => {
    try {
      await logout();
      router.replace('/login');
    } catch (error) {
      console.error('❌ [MANAGE] Error during logout:', error);
      Alert.alert('Logout failed', 'Please try again.');
    }
  }, [logout, router]);

  const handleAccountDeleted = useCallback(async () => {
    await performLogout();
  }, [performLogout]);

  const handleSignOut = async () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            await performLogout();
          },
        },
      ]
    );
  };

  const handleThemeSelect = (mode: ThemeMode) => {
    setThemeMode(mode);
    setShowThemeModal(false);
  };

  const getThemeLabel = (mode: ThemeMode) => {
    switch (mode) {
      case 'light':
        return 'Light';
      case 'dark':
        return 'Dark';
      case 'system':
        return 'System';
    }
  };

  const getThemeIcon = (mode: ThemeMode, size: number, color: string) => {
    switch (mode) {
      case 'light':
        return <SunIcon size={size} color={color} />;
      case 'dark':
        return <MoonIcon size={size} color={color} />;
      case 'system':
        return <MonitorIcon size={size} color={color} />;
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      console.log('🔄 [MANAGE] Refreshing subscription and user data');
      // Refresh both subscription status and user data
      await Promise.all([
        refresh(), // Refresh Stripe subscription status
        refreshUser(), // Refresh user data from /user endpoint
      ]);
      console.log('✅ [MANAGE] Refresh complete');
    } catch (error) {
      console.error('❌ [MANAGE] Error refreshing:', error);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleManageSubscription = async () => {
    try {
      console.log('🔧 [MANAGE] Opening subscription management');
      await manageSubscription();
    } catch (error) {
      console.error('Error managing subscription:', error);
      Alert.alert('Error', 'Failed to open subscription management');
    }
  };

  const handleRestorePurchases = async () => {
    if (!restorePurchases) {
      return;
    }

    try {
      console.log('♻️ [MANAGE] Restoring Apple purchases');
      await restorePurchases();
      await refresh();
      console.log('✅ [MANAGE] Restore complete, subscription refreshed');
    } catch (error: any) {
      console.error('Error restoring purchases:', error);
      Alert.alert('Restore Failed', error?.message || 'Unable to restore purchases');
    }
  };

  const handleOpenExplorer = useCallback(async () => {
    await openExternalUrl(explorerUrl, {
      unavailable: 'Unable to open the block explorer.',
      failure: 'Failed to open the block explorer',
    });
  }, [explorerUrl, openExternalUrl]);

  const handleLearnMore = useCallback(async () => {
    await openExternalUrl(pryvSiteUrl, {
      unavailable: 'Unable to open the Pryv website.',
      failure: 'Failed to open the Pryv website',
    });
  }, [openExternalUrl, pryvSiteUrl]);

  const toggleSection = (key: SectionKey) => {
    setOpenSections((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const renderAccordionSection = (
    key: SectionKey,
    title: string,
    description: string | undefined,
    content: React.ReactNode
  ) => (
    <View style={styles.section}>
      <TouchableOpacity
        style={styles.accordionHeader}
        onPress={() => {
          hapticLight();
          toggleSection(key);
        }}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.sectionTitle, { color: text }]}>{title}</Text>
          {description ? (
            <Text style={[styles.sectionSubtitle, { color: subtext }]}>{description}</Text>
          ) : null}
        </View>
        <Text style={[styles.accordionIndicator, { color: brandBlue }]}>
          {openSections[key] ? '−' : '+'}
        </Text>
      </TouchableOpacity>

      {openSections[key] && <View style={styles.accordionContent}>{content}</View>}
    </View>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: border }]}>
        <TouchableOpacity
          onPress={() => {
            hapticLight();
            router.back();
          }}
        >
          <Text style={[styles.backButton, { color: brandBlue }]}>← Back</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: text }]}>Settings</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {renderAccordionSection(
          'subscription',
          'Subscription',
          'See plan status, usage, and manage billing',
          <>
            <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
              <View style={styles.cardRow}>
                <Text style={[styles.cardLabel, { color: subtext }]}>Current Plan</Text>
                <View style={styles.tierBadge}>
                  <Text style={[styles.tierText, { color: brandBlue }]}>
                    {(usageData.tier ?? 'free').toUpperCase()}
                  </Text>
                </View>
              </View>

              <View style={styles.cardRow}>
                <Text style={[styles.cardLabel, { color: subtext }]}>Status</Text>
                <Text style={[styles.cardValue, { color: text }]}>{statusLabel}</Text>
              </View>
              <View style={styles.cardRow}>
                <Text style={[styles.cardLabel, { color: subtext }]}>Provider</Text>
                <Text style={[styles.cardValue, { color: text }]}>{providerLabel}</Text>
              </View>
              {showBillingRow && (
                <View style={styles.cardRow}>
                  <Text style={[styles.cardLabel, { color: subtext }]}>{billingLabel}</Text>
                  <Text style={[styles.cardValue, { color: text }]}>{periodEndLabel}</Text>
                </View>
              )}
              {cancellationScheduled && cancellationDateLabel && (
                <View style={styles.cardRow}>
                  <Text style={[styles.cardLabel, { color: subtext }]}>Cancels on</Text>
                  <Text style={[styles.cardValue, { color: text }]}>{cancellationDateLabel}</Text>
                </View>
              )}

              {/* Usage Display - Always shows as percentage */}
              <View style={styles.cardRow}>
                <Text style={[styles.cardLabel, { color: subtext }]}>Used</Text>
                <Text style={[styles.cardValue, { color: text }]}>
                  {calculateUsagePercentage(
                    usageData.usdSpentInPeriod ?? 0,
                    usageData.maxUsdSpent ?? 0
                  )}
                </Text>
              </View>
            </View>

            <View style={[styles.subscriptionLegalCard, { borderColor: border, backgroundColor: card }]}>
              <Text style={[styles.subscriptionLegalHeading, { color: text }]}>
                Subscription terms
              </Text>
              <Text style={[styles.subscriptionLegalText, { color: subtext }]}>
                Subscriptions auto-renew until canceled. Manage in Apple or Stripe settings depending
                on your provider. Review our policies any time:
              </Text>
              <View style={styles.subscriptionLegalLinks}>
                <TouchableOpacity
                  onPress={() => {
                    hapticLight();
                    void openExternalUrl(privacyPolicyUrl, {
                      unavailable: 'Unable to open Privacy Policy.',
                      failure: 'Failed to open Privacy Policy.',
                    });
                  }}
                >
                  <Text style={[styles.subscriptionLegalLink, { color: brandBlue }]}>
                    Privacy Policy
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    hapticLight();
                    void openExternalUrl(termsOfUseUrl, {
                      unavailable: 'Unable to open Terms of Use.',
                      failure: 'Failed to open Terms of Use.',
                    });
                  }}
                >
                  <Text style={[styles.subscriptionLegalLink, { color: brandBlue }]}>
                    Terms of Use
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {needsAppleRestoreNotice && (
              <View style={[styles.appleNotice, { borderColor: brandBlue, backgroundColor: card }]}>
                <Text style={[styles.appleNoticeTitle, { color: brandBlue }]}>
                  Apple subscription detected
                </Text>
                <Text style={[styles.appleNoticeText, { color: subtext }]}>
                  Your Apple purchase hasn&apos;t synced to Pryv yet. Tap Restore to refresh or open Apple
                  subscription settings to make changes.
                </Text>
              </View>
            )}

            <View style={styles.buttonRow}>
              {showManageButton ? (
                <Button
                  title={manageCtaLabel}
                  variant="default"
                  style={[styles.upgradeButton, { backgroundColor: brandBlue, flex: 1 }]}
                  onPress={handleManageSubscription}
                />
              ) : (
                <Button
                  title="Upgrade to Pro"
                  variant="default"
                  style={[styles.upgradeButton, { backgroundColor: brandBlue, flex: 1 }]}
                  onPress={() => {
                    console.log('📱 [MANAGE] Navigating to subscription screen');
                    router.push('/subscription');
                  }}
                />
              )}
              <TouchableOpacity
                style={[
                  styles.refreshButton,
                  { 
                    borderColor: border, 
                    backgroundColor: card,
                  },
                ]}
                  onPress={() => {
                    hapticLight();
                    void handleRefresh();
                  }}
                disabled={isRefreshing || checking}
              >
                {isRefreshing || checking ? (
                  <LottieLoading size={24} />
                ) : (
                  <>
                    <RefreshIcon size={16} color={brandBlue} />
                    <Text style={[styles.refreshButtonText, { color: brandBlue }]}>
                      Refresh
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
            {showRestorePurchases && (
              <TouchableOpacity
                style={[styles.restorePurchaseButton, { borderColor: brandBlue }]}
                onPress={() => {
                  hapticLight();
                  void handleRestorePurchases();
                }}
              >
                <Text style={[styles.restorePurchaseText, { color: brandBlue }]}>
                  Restore Purchases
                </Text>
              </TouchableOpacity>
            )}
          </>
        )}

        {renderAccordionSection(
          'preferences',
          'Preferences',
          'Theme and personal settings',
          <>
            <TouchableOpacity
              style={[styles.preferenceRow, { borderBottomColor: border }]}
              onPress={() => {
                hapticLight();
                setShowThemeModal(true);
              }}
            >
              <Text style={[styles.preferenceLabel, { color: text }]}>Theme</Text>
              <View style={styles.preferenceRight}>
                {getThemeIcon(themeMode, 16, subtext)}
                <Text style={[styles.preferenceValue, { color: subtext }]}>
                  {getThemeLabel(themeMode)}
                </Text>
                <ChevronDownIcon size={16} color={subtext} />
              </View>
            </TouchableOpacity>

            <View
              style={[
                styles.preferenceRow,
                styles.supportRow,
                { borderBottomColor: border },
              ]}
            >
              <View style={styles.preferenceColumn}>
                <Text style={[styles.preferenceLabel, { color: text }]}>
                  Contact support on Telegram
                </Text>
              </View>
              <Button
                title="Open Telegram"
                size="sm"
                style={[styles.externalLinkButton, { backgroundColor: brandBlue }]}
                textStyle={{ color: '#FFFFFF' }}
                onPress={() =>
                  void openExternalUrl(telegramSupportUrl, {
                    unavailable: 'Unable to open Telegram support.',
                    failure: 'Failed to open Telegram support',
                  })
                }
              />
            </View>

            <View
              style={[
                styles.preferenceRow,
                { borderBottomColor: border, borderBottomWidth: 0 },
              ]}
            >
              <Text style={[styles.preferenceLabel, { color: text }]}>
                Learn more about Pryv
              </Text>
              <Button
                title={`Visit ${pryvDisplayHost}`}
                size="sm"
                style={[styles.externalLinkButton, { backgroundColor: brandBlue }]}
                textStyle={{ color: '#FFFFFF' }}
                onPress={() => void handleLearnMore()}
              />
            </View>
          </>
        )}

        {renderAccordionSection(
          'rewards',
          'Rewards',
          'View points and membership NFTs',
          <RewardsCard />
        )}

        {renderAccordionSection(
          'account',
          'Account',
          'Wallet, email, and explorer link',
          <>
            <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
              <View style={styles.cardRow}>
                <Text style={[styles.cardLabel, { color: subtext }]}>Wallet Address</Text>
                <Text style={[styles.cardValue, { color: text }]}>
                  {walletAddressDisplayString}
                </Text>
              </View>
              
              {user?.email && (
                <View style={styles.cardRow}>
                  <Text style={[styles.cardLabel, { color: subtext }]}>Email</Text>
                  <Text style={[styles.cardValue, { color: text }]}>{user.email}</Text>
                </View>
              )}

              <TouchableOpacity
                style={[
                  styles.explorerButton,
                  { borderColor: brandBlue, backgroundColor: card },
                ]}
                onPress={() => {
                  hapticLight();
                  void handleOpenExplorer();
                }}
                onLongPress={() => {
                  hapticLight();
                  void copyLinkToClipboard('Explorer link', explorerUrl);
                }}
                delayLongPress={250}
              >
                <Text style={[styles.explorerButtonText, { color: brandBlue }]}>
                  View account on explorer
                </Text>
              </TouchableOpacity>
              <View style={styles.linkPreviewRow}>
                <Text
                  style={[styles.linkPreviewText, { color: subtext }]}
                  numberOfLines={1}
                  selectable
                >
                  {explorerUrl}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    hapticLight();
                    void copyLinkToClipboard('Explorer link', explorerUrl);
                  }}
                  style={styles.linkPreviewCopyButton}
                  accessibilityLabel="Copy explorer link"
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <CopyIcon size={14} color={subtext} />
                </TouchableOpacity>
              </View>

              {DIAGNOSTICS_ENABLED && (
                <View style={{ gap: 10 }}>
                  <Text style={[styles.cardLabel, { color: subtext }]}>
                    Diagnostics (no prompt text / no PII)
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      style={[
                        styles.explorerButton,
                        { borderColor: brandBlue, backgroundColor: card, flex: 1 },
                      ]}
                      onPress={() => {
                        hapticLight();
                        void handleCopyDiagnostics();
                      }}
                    >
                      <Text style={[styles.explorerButtonText, { color: brandBlue }]}>
                        Copy diagnostics
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.explorerButton,
                        { borderColor: brandBlue, backgroundColor: card, flex: 1 },
                      ]}
                      onPress={handleViewDiagnostics}
                    >
                      <Text style={[styles.explorerButtonText, { color: brandBlue }]}>
                        View
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.explorerButton,
                        { borderColor: border, backgroundColor: card, flex: 1 },
                      ]}
                      onPress={() => {
                        hapticLight();
                        handleClearDiagnostics();
                      }}
                    >
                      <Text style={[styles.explorerButtonText, { color: subtext }]}>
                        Clear
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            <View style={[styles.dangerCard, { borderColor: border, backgroundColor: card }]}>
              <Text style={[styles.dangerTitle, { color: text }]}>Delete account</Text>
              <Text style={[styles.dangerDescription, { color: subtext }]}>
                Permanently delete your chats, subscription, and profile data. This action cannot be
                undone.
              </Text>

              <DeleteAccountButton userId={userHash} onAccountDeleted={handleAccountDeleted} />

              {!userHash && (
                <Text style={[styles.helperText, { color: subtext }]}>
                  Connect your wallet to enable account deletion.
                </Text>
              )}
            </View>
          </>
        )}

        {/* Sign Out */}
        <View style={styles.section}>
          <Button
            title="Sign Out"
            variant="destructive"
            onPress={handleSignOut}
          >
            <View style={styles.buttonContent}>
              <LogOutIcon size={16} color="#FFFFFF" />
              <Text style={styles.buttonText}>Sign Out</Text>
            </View>
          </Button>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Theme Selection Modal */}
      <Modal
        visible={showThemeModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowThemeModal(false)}
      >
        <Pressable
          style={styles.modalOverlay}
          onPress={() => {
            hapticLight();
            setShowThemeModal(false);
          }}
        >
          <View style={[styles.modalContent, { backgroundColor: card, borderColor: border }]}>
            <Text style={[styles.modalTitle, { color: text }]}>Select Theme</Text>
            
            {(['light', 'dark', 'system'] as ThemeMode[]).map((mode) => (
              <TouchableOpacity
                key={mode}
                style={[styles.themeOption, { borderBottomColor: border }]}
                onPress={() => {
                  hapticLight();
                  handleThemeSelect(mode);
                }}
              >
                <View style={styles.themeOptionLeft}>
                  {getThemeIcon(mode, 20, text)}
                  <Text style={[styles.themeOptionLabel, { color: text }]}>
                    {getThemeLabel(mode)}
                  </Text>
                </View>
                {themeMode === mode && <CheckIcon size={20} color={brandBlue} />}
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>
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
    paddingHorizontal: 16,
  },
  section: {
    marginTop: 24,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 12,
  },
  sectionSubtitle: {
    fontSize: 13,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    gap: 16,
  },
  cardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardLabel: {
    fontSize: 14,
  },
  cardValue: {
    fontSize: 14,
    fontWeight: '500',
  },
  tierBadge: {
    backgroundColor: 'rgba(135, 206, 238, 0.2)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  tierText: {
    fontSize: 12,
    fontWeight: '700',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 12,
  },
  appleNotice: {
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    gap: 4,
  },
  appleNoticeTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  appleNoticeText: {
    fontSize: 13,
    lineHeight: 18,
  },
  restorePurchaseButton: {
    marginTop: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restorePurchaseText: {
    fontSize: 14,
    fontWeight: '600',
  },
  subscriptionLegalCard: {
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
  },
  subscriptionLegalHeading: {
    fontSize: 14,
    fontWeight: '600',
  },
  subscriptionLegalText: {
    fontSize: 13,
    lineHeight: 18,
  },
  subscriptionLegalLinks: {
    flexDirection: 'row',
    gap: 16,
  },
  subscriptionLegalLink: {
    fontSize: 14,
    fontWeight: '600',
  },
  upgradeButton: {
    marginTop: 0,
  },
  refreshButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
    minWidth: 100,
  },
  refreshButtonText: {
    fontSize: 14,
    fontWeight: '500',
  },
  preferenceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  preferenceColumn: {
    flex: 1,
    gap: 8,
  },
  preferenceLabel: {
    fontSize: 16,
  },
  preferenceRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  preferenceValue: {
    fontSize: 14,
  },
  linkPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  linkPreviewText: {
    flex: 1,
    fontSize: 12,
  },
  linkPreviewCopyButton: {
    padding: 4,
    borderRadius: 999,
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '500',
  },
  supportRow: {
    alignItems: 'flex-start',
    gap: 16,
  },
  externalLinkButton: {
    minWidth: 140,
    paddingHorizontal: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalContent: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 16,
  },
  themeOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  themeOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  themeOptionLabel: {
    fontSize: 16,
  },
  explorerButton: {
    marginTop: 4,
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  explorerButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  accordionIndicator: {
    fontSize: 24,
    fontWeight: '700',
  },
  accordionContent: {
    marginTop: 8,
    gap: 12,
  },
  dangerCard: {
    marginTop: 16,
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  dangerTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  dangerDescription: {
    fontSize: 13,
    lineHeight: 18,
  },
  helperText: {
    fontSize: 12,
    textAlign: 'center',
    fontStyle: 'italic',
  },
});
