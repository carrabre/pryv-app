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
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Toast from 'react-native-toast-message';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useTheme, ThemeMode } from '@/providers/ThemeProvider';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { Button } from '@/components/ui/Button';
import { BotIcon, CheckIcon, LogOutIcon, MonitorIcon, MoonIcon, RefreshIcon, SunIcon } from '@/components/icons';
import { calculateUsagePercentage } from '@/utils/api';
import { LottieLoading } from '@/components/LottieLoading';
import { formatHumanDate } from '@/utils/time';
import {
  getEntitlementPeriodEnd,
  getEntitlementProvider,
  getEntitlementStatusLabel,
  getEntitlementTier,
  hasPaidEntitlement,
  isEntitlementEndingSoon,
} from '@/subscriptions/entitlement';
import {
  APPLE_IAP_ENABLED,
  STRIPE_CHECKOUT_ENABLED,
  resolveSubscriptionPurchasePlatform,
} from '@/subscriptions/constants';
import { DeleteAccountButton } from '@/components/DeleteAccountButton';
import { hapticLight } from '@/utils/haptics';

type SectionKey = 'subscription' | 'preferences' | 'account' | 'rewards';

export default function ManageScreen() {
  const router = useRouter();
  const {
    account,
    user,
    userHash,
    canSignAuthenticatedRequests,
    walletAddressDisplayString,
    refreshUser,
    logout,
  } = useAccount();
  const { deleteAllChats } = useChatHistoryContext();
  const explorerBaseUrl = 'https://explorer.appchain.xyz';
  const pryvSiteUrl = 'https://pryv.ai';
  const telegramSupportUrl = 'https://t.me/+8ooW6L1oXElmNTMx';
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
  const [isDeletingAllChats, setIsDeletingAllChats] = useState(false);
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    subscription: false,
    preferences: false,
    account: false,
    rewards: false,
  });

  // Refresh user data on mount so dashboard reflects latest state without auto-triggering the refresh CTA
  useEffect(() => {
    if (!account || !userHash) {
      return;
    }

    (async () => {
      try {
        await refreshUser();
      } catch {}
    })();
  }, [account, userHash, refreshUser]);

  const hasActiveEntitlement = hasPaidEntitlement(subscriptionStatus);
  const entitlementProvider = getEntitlementProvider(subscriptionStatus);
  const purchasePlatform = resolveSubscriptionPurchasePlatform({
    appleIapEnabled: APPLE_IAP_ENABLED,
    platformOs: Platform.OS,
    stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
  });
  const isApplePurchasePlatform = purchasePlatform === 'apple';
  const appleEntitlementDetected =
    hasActiveEntitlement && entitlementProvider === 'apple';
  const stripeEntitlementDetected =
    hasActiveEntitlement && entitlementProvider === 'stripe';
  const showSubscriptionStatePending =
    Boolean(userHash) && !hasActiveEntitlement && !canSignAuthenticatedRequests;
  const entitlementTier = getEntitlementTier(subscriptionStatus);
  const effectiveTier =
    (hasActiveEntitlement && entitlementTier) ||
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
    isEntitlementEndingSoon(subscriptionStatus)
  );
  const cancellationDateLabel = formatHumanDate(
    subscriptionStatus.cancelAt ??
      subscriptionStatus.cancel_at ??
      getEntitlementPeriodEnd(subscriptionStatus)
  );
  const periodEndLabel = formatHumanDate(getEntitlementPeriodEnd(subscriptionStatus));
  const billingLabel = cancellationScheduled ? 'Access until' : 'Renews';
  const statusLabel = showSubscriptionStatePending
    ? 'Refreshing billing state'
    : getEntitlementStatusLabel(subscriptionStatus);
  const providerLabel = appleEntitlementDetected
    ? 'Apple In-App Purchase'
    : stripeEntitlementDetected
    ? 'Stripe'
    : showSubscriptionStatePending
    ? 'Wallet reconnecting'
    : hasActiveEntitlement
    ? 'Subscription active'
    : 'No active subscription';
  const manageCtaLabel = appleEntitlementDetected
    ? 'Manage on Apple'
    : stripeEntitlementDetected
    ? 'Manage on Stripe'
    : 'Manage Subscription';
  const billingManagementCopy = appleEntitlementDetected
    ? 'Manage renewals and cancellations in Apple subscription settings.'
    : stripeEntitlementDetected
    ? 'Billing for this account is managed in the Stripe customer portal.'
    : showSubscriptionStatePending
    ? 'We are reconnecting your wallet before showing current billing options.'
    : isApplePurchasePlatform
    ? 'Buy on the subscription screen with Apple IAP, or restore an existing Apple purchase.'
    : 'Choose a paid plan to unlock chat access.';
  const showRestorePurchases =
    !showSubscriptionStatePending &&
    isApplePurchasePlatform &&
    typeof restorePurchases === 'function' &&
    !stripeEntitlementDetected;
  const needsAppleRestoreNotice = false;
  const showManageButton =
    !showSubscriptionStatePending && (appleEntitlementDetected || stripeEntitlementDetected);
  const showBillingRow = Boolean(periodEndLabel) && hasActiveEntitlement;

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
      } catch {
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
      } catch {
        Alert.alert('Copy failed', 'Unable to copy link to clipboard right now.');
      }
    },
    []
  );

  const performLogout = useCallback(async () => {
    try {
      await logout();
      router.replace('/login');
    } catch {
      Alert.alert('Logout failed', 'Please try again.');
    }
  }, [logout, router]);

  const handleAccountDeleted = useCallback(async () => {
    await performLogout();
  }, [performLogout]);

  const signAccountActionMessage = useCallback(
    async (message: string) => {
      if (!account?.signMessage) {
        throw new Error('Wallet signing not available');
      }
      return account.signMessage({ message });
    },
    [account]
  );

  const performDeleteAllChats = useCallback(async () => {
    if (!userHash) {
      throw new Error('Missing user ID');
    }

    setIsDeletingAllChats(true);
    try {
      await deleteAllChats(userHash);
      Toast.show({
        type: 'success',
        text1: 'All chats deleted',
        text2: 'Your chat history has been permanently removed.',
      });
    } finally {
      setIsDeletingAllChats(false);
    }
  }, [deleteAllChats, userHash]);

  const handleDeleteAllChats = useCallback(() => {
    if (!userHash) {
      Alert.alert('Missing account', 'Connect your wallet to manage chat history.');
      return;
    }
    if (!canSignAuthenticatedRequests) {
      Alert.alert('Wallet required', 'Reconnect your wallet to authorize chat deletion.');
      return;
    }

    Alert.alert(
      'Delete all chats',
      'This will permanently delete your full chat history. This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete all',
          style: 'destructive',
          onPress: () => {
            void performDeleteAllChats().catch((error: any) => {
              Alert.alert(
                'Delete failed',
                error?.message || 'Unable to delete all chats right now.'
              );
            });
          },
        },
      ],
      { cancelable: true }
    );
  }, [canSignAuthenticatedRequests, performDeleteAllChats, userHash]);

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
      // Refresh both subscription status and user data
      await Promise.all([
        refresh(), // Refresh Stripe subscription status
        refreshUser(), // Refresh user data from /user endpoint
      ]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleManageSubscription = async () => {
    try {
      await manageSubscription();
    } catch {
      Alert.alert('Error', 'Failed to open subscription management');
    }
  };

  const handleRestorePurchases = async () => {
    if (!restorePurchases) {
      return;
    }

    try {
      await restorePurchases();
      await refresh();
    } catch (error: any) {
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

  const isDarkModeEnabled = themeMode === 'dark';
  const isProTier = effectiveTier === 'pro';
  const accountSubtitle = account?.address || user?.email
    ? 'Wallet, email, and explorer link'
    : 'Connect your wallet to manage account details';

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
        <View style={styles.heroSection}>
          <View style={[styles.heroCircle, { backgroundColor: brandBlue }]}>
            <BotIcon size={34} color="#FFFFFF" />
          </View>
        </View>

        {renderAccordionSection(
          'account',
          'Account',
          accountSubtitle,
          <>
            {(account?.address || user?.email) && (
              <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
                {account?.address ? (
                  <View style={styles.cardRow}>
                    <Text style={[styles.cardLabel, { color: subtext }]}>Wallet</Text>
                    <Text style={[styles.cardValue, { color: text }]} numberOfLines={1}>
                      {walletAddressDisplayString}
                    </Text>
                  </View>
                ) : null}
                {user?.email ? (
                  <View style={styles.cardRow}>
                    <Text style={[styles.cardLabel, { color: subtext }]}>Email</Text>
                    <Text style={[styles.cardValue, { color: text }]} numberOfLines={1}>
                      {user.email}
                    </Text>
                  </View>
                ) : null}
                <TouchableOpacity
                  style={[
                    styles.explorerButton,
                    { borderColor: border, backgroundColor: background },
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
                  <Text style={[styles.explorerButtonText, { color: text }]}>
                    View explorer link
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <View style={[styles.dangerCard, { borderColor: border, backgroundColor: card }]}>
              <Text style={[styles.dangerTitle, { color: text }]}>Delete all chats</Text>
              <Text style={[styles.dangerDescription, { color: subtext }]}>
                Remove every conversation while keeping your account and subscription active.
              </Text>

              <Button
                title="Delete All Chats"
                variant="destructive"
                loading={isDeletingAllChats}
                disabled={!userHash || !canSignAuthenticatedRequests || isDeletingAllChats}
                onPress={handleDeleteAllChats}
                style={styles.deleteAllChatsButton}
              />
              <Text style={[styles.helperText, { color: subtext }]}>
                This only deletes chats. Your account remains active.
              </Text>

              <Text style={[styles.dangerTitle, { color: text }]}>Delete account</Text>
              <Text style={[styles.dangerDescription, { color: subtext }]}>
                Permanently delete your chats, subscription, and profile data. This action cannot be
                undone.
              </Text>

              <DeleteAccountButton
                userId={userHash}
                walletAddress={account?.address}
                signMessage={account?.signMessage ? signAccountActionMessage : undefined}
                onAccountDeleted={handleAccountDeleted}
                disabled={!canSignAuthenticatedRequests}
              />

              {(!userHash || !canSignAuthenticatedRequests) && (
                <Text style={[styles.helperText, { color: subtext }]}>
                  Connect your wallet to enable deletion actions.
                </Text>
              )}
            </View>
          </>
        )}

        {renderAccordionSection(
          'rewards',
          'Rewards',
          'View points and membership NFTs',
          <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
            <Text style={[styles.cardValue, { color: text }]}>Rewards are not yet available in this build.</Text>
            <Text style={[styles.helperText, { color: subtext }]}>
              Your account and subscription are unaffected while rewards support is being added.
            </Text>
          </View>
        )}

        {renderAccordionSection(
          'preferences',
          'Preferences',
          'Theme and personal settings',
          <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
            <TouchableOpacity
              style={[styles.preferenceRow, { borderBottomColor: border }]}
              onPress={() => {
                hapticLight();
                setShowThemeModal(true);
              }}
            >
              <Text style={[styles.preferenceLabel, { color: text }]}>Dark Mode</Text>
              <View style={[styles.togglePill, { backgroundColor: isDarkModeEnabled ? brandBlue : '#D1D1D6' }]}>
                <View
                  style={[
                    styles.toggleKnob,
                    isDarkModeEnabled && styles.toggleKnobActive,
                  ]}
                />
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
                  Contact Support
                </Text>
              </View>
              <Button
                title="Open Telegram"
                size="sm"
                style={styles.externalLinkButton}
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
                Visit Our Website
              </Text>
              <Button
                title="Visit Pryv.ai"
                size="sm"
                style={styles.externalLinkButton}
                onPress={() => void handleLearnMore()}
              />
            </View>
          </View>
        )}

        {renderAccordionSection(
          'subscription',
          'Subscription',
          'See plan status, usage, and manage billing',
          <>
            <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
              <View style={styles.cardRow}>
                <Text style={[styles.cardLabel, { color: subtext }]}>Current Plan</Text>
                <View style={styles.planPills}>
                  <View
                    style={[
                      styles.planPill,
                      {
                        backgroundColor: isProTier ? background : '#DFDFDF',
                        borderColor: isProTier ? border : 'transparent',
                      },
                    ]}
                  >
                    <Text style={[styles.planPillText, { color: text }]}>Basic</Text>
                  </View>
                  <View
                    style={[
                      styles.planPill,
                      { backgroundColor: isProTier ? brandBlue : background, borderColor: border },
                    ]}
                  >
                    <Text
                      style={[
                        styles.planPillText,
                        { color: isProTier ? '#FFFFFF' : text },
                      ]}
                    >
                      Pro
                    </Text>
                  </View>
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

            {stripeEntitlementDetected && (
              <View style={[styles.providerNotice, { borderColor: brandBlue, backgroundColor: card }]}>
                <Text style={[styles.providerNoticeTitle, { color: text }]}>
                  Manage this subscription in Stripe
                </Text>
                <Text style={[styles.providerNoticeText, { color: subtext }]}>
                  This account already has a Stripe subscription. Use the Stripe billing portal to
                  switch plans, update payment methods, or cancel.
                </Text>
              </View>
            )}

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
              ) : !showSubscriptionStatePending ? (
                <Button
                  title={isApplePurchasePlatform ? 'View Apple Plans' : 'View Paid Plans'}
                  variant="default"
                  style={[styles.upgradeButton, { backgroundColor: brandBlue, flex: 1 }]}
                  onPress={() => {
                    router.push('/subscription');
                  }}
                />
              ) : (
                <View style={{ flex: 1 }} />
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
            <Text style={[styles.subscriptionHelperText, { color: subtext }]}>
              {billingManagementCopy}
            </Text>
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

        <View style={styles.section}>
          <Button
            title={hasActiveEntitlement ? 'Manage Subscription' : 'Upgrade'}
            onPress={() => {
              if (showManageButton) {
                void handleManageSubscription();
                return;
              }
              router.push('/subscription');
            }}
          />
        </View>

        <View style={[styles.section, { marginTop: 6 }]}>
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
    paddingHorizontal: 16,
  },
  heroSection: {
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 8,
  },
  heroCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: {
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  sectionSubtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  cardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardLabel: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  cardValue: {
    fontSize: 14,
    fontWeight: '500',
    letterSpacing: -0.2,
  },
  planPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  planPill: {
    minWidth: 72,
    minHeight: 28,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  planPillText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.3,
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
    gap: 10,
    marginTop: 12,
  },
  appleNotice: {
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    gap: 4,
  },
  providerNotice: {
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    gap: 4,
  },
  providerNoticeTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  providerNoticeText: {
    fontSize: 13,
    lineHeight: 18,
  },
  appleNoticeTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  appleNoticeText: {
    fontSize: 13,
    lineHeight: 18,
  },
  subscriptionHelperText: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'left',
  },
  restorePurchaseButton: {
    marginTop: 12,
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restorePurchaseText: {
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
    minHeight: 64,
    paddingHorizontal: 16,
    borderRadius: 22,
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
    minHeight: 54,
    borderBottomWidth: 1,
  },
  preferenceColumn: {
    flex: 1,
    gap: 8,
  },
  preferenceLabel: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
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
    alignItems: 'center',
    gap: 16,
  },
  externalLinkButton: {
    minWidth: 128,
  },
  togglePill: {
    width: 46,
    height: 28,
    borderRadius: 999,
    padding: 3,
    justifyContent: 'center',
  },
  toggleKnob: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
  },
  toggleKnobActive: {
    transform: [{ translateX: 18 }],
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalContent: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 24,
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
    minHeight: 48,
    borderRadius: 18,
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
    justifyContent: 'space-between',
    paddingLeft: 10,
    paddingRight: 4,
    paddingVertical: 14,
  },
  accordionIndicator: {
    fontSize: 28,
    fontWeight: '400',
  },
  accordionContent: {
    marginTop: 2,
    marginBottom: 8,
    gap: 12,
  },
  dangerCard: {
    marginTop: 16,
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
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
  deleteAllChatsButton: {
    marginTop: 4,
  },
  helperText: {
    fontSize: 12,
    lineHeight: 16,
  },
});
