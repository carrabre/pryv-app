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
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { Button } from '@/components/ui/Button';
import { LogOutIcon, ChevronDownIcon, SunIcon, MoonIcon, MonitorIcon, CheckIcon, RefreshIcon, CopyIcon } from '@/components/icons';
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
import { DeleteAccountButton } from '@/components/DeleteAccountButton';
import { hapticLight } from '@/utils/haptics';

type SectionKey = 'subscription' | 'preferences' | 'account';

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
  const [isDeletingAllChats, setIsDeletingAllChats] = useState(false);
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    subscription: true,
    preferences: false,
    account: false,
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
  const appleEntitlementDetected =
    hasActiveEntitlement && entitlementProvider === 'apple';
  const stripeEntitlementDetected =
    hasActiveEntitlement && entitlementProvider === 'stripe';
  const entitlementTier = getEntitlementTier(subscriptionStatus);
  const effectiveTier =
    (hasActiveEntitlement && entitlementTier) ||
    'free';
  const currentPlanLabel = hasActiveEntitlement ? effectiveTier.toUpperCase() : 'NO PLAN';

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
  const statusLabel = getEntitlementStatusLabel(subscriptionStatus);
  const providerLabel = appleEntitlementDetected
    ? 'Apple In-App Purchase'
    : stripeEntitlementDetected
    ? 'Stripe'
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
    : 'Choose a paid plan to unlock chat access.';
  const showRestorePurchases =
    appleEntitlementDetected && typeof restorePurchases === 'function';
  const needsAppleRestoreNotice = false;
  const showManageButton = appleEntitlementDetected || stripeEntitlementDetected;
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
                    {currentPlanLabel}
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
              ) : (
                <Button
                  title="View Paid Plans"
                  variant="default"
                  style={[styles.upgradeButton, { backgroundColor: brandBlue, flex: 1 }]}
                  onPress={() => {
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
          'account',
          'Account',
          'Chat history and account controls',
          <>
            {/* <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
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

            </View> */}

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
    textAlign: 'center',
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
  deleteAllChatsButton: {
    marginTop: 4,
  },
  helperText: {
    fontSize: 12,
    textAlign: 'center',
    fontStyle: 'italic',
  },
});
