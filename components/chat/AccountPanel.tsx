import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import { DeleteAccountButton } from '@/components/DeleteAccountButton';
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  LogOutIcon,
  LockIcon,
  MoonIcon,
  RefreshIcon,
  SettingsIcon,
  SunIcon,
  XIcon,
} from '@/components/icons';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useTheme, type ThemeMode } from '@/providers/ThemeProvider';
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
import { calculateUsagePercentage } from '@/utils/api';
import { formatHumanDate } from '@/utils/time';
import { hapticLight } from '@/utils/haptics';
import { PryvBrandBall } from '@/components/chat/PryvBrandBall';

const PRIVACY_POLICY_URL = 'https://www.pryv.ai/privacy-policy';
const TERMS_OF_USE_URL = 'https://www.pryv.ai/terms-of-use';
const PRYV_SITE_URL = 'https://pryv.ai';

type PanelMode = 'account' | 'subscription';

interface AccountPanelProps {
  mode?: PanelMode;
  onClose: () => void;
  onRequireAuth?: () => void;
}

export function AccountPanel({
  mode = 'account',
  onClose,
  onRequireAuth,
}: AccountPanelProps) {
  const insets = useSafeAreaInsets();
  const {
    account,
    canSignAuthenticatedRequests,
    isAuthenticated,
    logout,
    refreshUser,
    user,
    userHash,
    walletAddressDisplayString,
  } = useAccount();
  const { deleteAllChats } = useChatHistoryContext();
  const { themeMode, setThemeMode } = useTheme();
  const {
    status: subscriptionStatus,
    checking,
    manageSubscription,
    productCatalog,
    refresh,
    restorePurchases,
    subscribe,
  } = useSubscriptionContext();

  const background = useThemeColor({}, 'surface');
  const surfaceElevated = useThemeColor({}, 'surfaceElevated');
  const surfaceOverlay = useThemeColor({}, 'surfaceOverlay');
  const surfaceBrandMuted = useThemeColor({}, 'surfaceBrandMuted');
  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const brandBlueStrong = useThemeColor({}, 'brandBlueStrong');
  const destructive = useThemeColor({}, 'destructive');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const textTertiary = useThemeColor({}, 'textTertiary');
  const iconStrong = useThemeColor({}, 'iconStrong');
  const backgroundCanvas = useThemeColor({}, 'canvas');
  const sheetScrim = useThemeColor({}, 'sheetScrim');

  const [selectedTier, setSelectedTier] = useState<Tier>('pro');
  const [isDeletingAllChats, setIsDeletingAllChats] = useState(false);
  const [isSubmittingPlan, setIsSubmittingPlan] = useState(false);

  const hasSubscription = hasPaidEntitlement(subscriptionStatus);
  const activeTier = getEntitlementTier(subscriptionStatus);
  const provider = getEntitlementProvider(subscriptionStatus);
  const purchasePlatform = resolveSubscriptionPurchasePlatform({
    appleIapEnabled: APPLE_IAP_ENABLED,
    platformOs: Platform.OS,
    stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
  });

  const usageSpent = user?.usdSpentInPeriod ?? subscriptionStatus.usdSpentInPeriod ?? 0;
  const usageMax = user?.maxUsdSpent ?? subscriptionStatus.maxUsdSpent ?? 0;
  const usagePercent = calculateUsagePercentage(usageSpent, usageMax);
  const selectedProduct = productCatalog.find((product) => product.tier === selectedTier) ?? productCatalog[1] ?? productCatalog[0];
  const providerLabel =
    provider === 'apple'
      ? 'Apple'
      : provider === 'stripe'
      ? 'Stripe'
      : 'Not connected';
  const statusLabel = getEntitlementStatusLabel(subscriptionStatus);
  const periodEndLabel = formatHumanDate(getEntitlementPeriodEnd(subscriptionStatus));
  const cancellationLabel = formatHumanDate(
    subscriptionStatus.cancelAt ??
      subscriptionStatus.cancel_at ??
      getEntitlementPeriodEnd(subscriptionStatus)
  );
  const showRenewal = Boolean(periodEndLabel) && hasSubscription;
  const renewalLabel = isEntitlementEndingSoon(subscriptionStatus)
    ? `Access until ${cancellationLabel}`
    : `Renews ${periodEndLabel}`;

  const scrollToSubscriptionFirst = mode === 'subscription';

  const handleOpenUrl = useCallback(async (url: string) => {
    try {
      const supported = await Linking.canOpenURL(url);
      if (!supported) {
        return;
      }
      await Linking.openURL(url);
    } catch {
      Alert.alert('Unavailable', 'Unable to open this link right now.');
    }
  }, []);

  const handleCopyWallet = useCallback(async () => {
    if (!account?.address) {
      return;
    }
    try {
      await Clipboard.setStringAsync(account.address);
      Toast.show({
        type: 'success',
        text1: 'Wallet copied',
        text2: account.address,
        position: 'bottom',
        visibilityTime: 1800,
      });
    } catch {
      Alert.alert('Copy failed', 'Unable to copy your wallet address right now.');
    }
  }, [account?.address]);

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
        position: 'bottom',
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
              Alert.alert('Delete failed', error?.message || 'Unable to delete all chats right now.');
            });
          },
        },
      ]
    );
  }, [canSignAuthenticatedRequests, performDeleteAllChats, userHash]);

  const handleLogout = useCallback(() => {
    Alert.alert(
      'Sign out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: () => {
            void logout().catch(() => {
              Alert.alert('Sign out failed', 'Please try again.');
            });
          },
        },
      ]
    );
  }, [logout]);

  const handleRefresh = useCallback(() => {
    void Promise.allSettled([refresh(), refreshUser()]);
  }, [refresh, refreshUser]);

  const handlePlanAction = useCallback(async () => {
    if (!isAuthenticated) {
      onRequireAuth?.();
      return;
    }

    setIsSubmittingPlan(true);
    try {
      if (hasSubscription) {
        await manageSubscription();
        return;
      }
      const tier = selectedProduct?.tier ?? 'pro';
      await subscribe({ tier });
    } catch (error: any) {
      Alert.alert('Unable to continue', error?.message || 'Please try again.');
    } finally {
      setIsSubmittingPlan(false);
    }
  }, [
    hasSubscription,
    isAuthenticated,
    manageSubscription,
    onRequireAuth,
    selectedProduct?.tier,
    subscribe,
  ]);

  const themeOptions = useMemo<{ mode: ThemeMode; label: string }[]>(
    () => [
      { mode: 'light', label: 'Light' },
      { mode: 'dark', label: 'Dark' },
      { mode: 'system', label: 'System' },
    ],
    []
  );

  if (!isAuthenticated) {
    return (
      <View style={[styles.fill, { backgroundColor: backgroundCanvas }]}>
        <View style={[styles.overlayFill, { backgroundColor: sheetScrim }]} />
        <View
          style={[
            styles.authFallback,
            {
              backgroundColor: surfaceOverlay,
              borderColor: border,
              paddingTop: insets.top + 16,
            },
          ]}
        >
          <View style={styles.panelTopRow}>
            <TouchableOpacity onPress={onClose} style={styles.closeButton}>
              <XIcon size={20} color={iconStrong} />
            </TouchableOpacity>
          </View>
          <PryvBrandBall size={84} style={styles.authBall} />
          <Text style={[styles.authTitle, { color: text }]}>Private Account</Text>
          <Text style={[styles.authBody, { color: textSecondary }]}>
            Sign in to manage your plan, theme, chat history, and account settings.
          </Text>
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              onRequireAuth?.();
            }}
            style={[styles.primaryButton, { backgroundColor: brandBlueStrong }]}
          >
            <Text style={styles.primaryButtonText}>Sign in</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: backgroundCanvas }]}>
      <View
        style={[
          styles.panel,
          {
            backgroundColor: backgroundCanvas,
            paddingTop: insets.top + 12,
            paddingBottom: Math.max(18, insets.bottom + 10),
          },
        ]}
      >
        <View style={styles.panelTopRow}>
          <View style={styles.panelIdentity}>
            <PryvBrandBall size={44} glow={false} />
            <View style={styles.panelIdentityCopy}>
              <Text style={[styles.panelTitle, { color: text }]}>Private Account</Text>
              <Text style={[styles.panelSubtitle, { color: textSecondary }]}>
                Theme, billing, and privacy controls
              </Text>
            </View>
          </View>
          <TouchableOpacity onPress={onClose} style={[styles.closeButton, { backgroundColor: surfaceElevated }]}>
            <XIcon size={18} color={iconStrong} />
          </TouchableOpacity>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.content,
            scrollToSubscriptionFirst && styles.subscriptionFirstSpacing,
          ]}
        >
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: text }]}>Preferences</Text>
            <Text style={[styles.sectionSubtitle, { color: textTertiary }]}>
              Theme and personal settings
            </Text>
            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <View style={styles.themeRow}>
                {themeOptions.map((option) => {
                  const active = option.mode === themeMode;
                  return (
                    <TouchableOpacity
                      key={option.mode}
                      onPress={() => {
                        hapticLight();
                        setThemeMode(option.mode);
                      }}
                      style={[
                        styles.themeButton,
                        {
                          backgroundColor: active ? brandBlueStrong : surfaceElevated,
                          borderColor: active ? brandBlueStrong : border,
                        },
                      ]}
                    >
                      {option.mode === 'light' ? (
                        <SunIcon size={16} color={active ? '#FFFFFF' : iconStrong} />
                      ) : option.mode === 'dark' ? (
                        <MoonIcon size={16} color={active ? '#FFFFFF' : iconStrong} />
                      ) : (
                        <SettingsIcon size={16} color={active ? '#FFFFFF' : iconStrong} />
                      )}
                      <Text
                        style={[
                          styles.themeButtonText,
                          { color: active ? '#FFFFFF' : text },
                        ]}
                      >
                        {option.label}
                      </Text>
                      {active ? <CheckIcon size={14} color="#FFFFFF" /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: text }]}>Subscription</Text>
            <Text style={[styles.sectionSubtitle, { color: textTertiary }]}>
              See plan status, usage, and manage billing
            </Text>

            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <View style={[styles.planToggleRow, { backgroundColor: surfaceElevated }]}>
                {(['basic', 'pro'] as Tier[]).map((tier) => {
                  const active = selectedTier === tier;
                  return (
                    <TouchableOpacity
                      key={tier}
                      onPress={() => {
                        hapticLight();
                        setSelectedTier(tier);
                      }}
                      style={[
                        styles.planToggleButton,
                        {
                          backgroundColor: active ? brandBlueStrong : 'transparent',
                        },
                      ]}
                    >
                      <LockIcon size={12} color={active ? '#FFFFFF' : iconStrong} />
                      <Text
                        style={[
                          styles.planToggleText,
                          { color: active ? '#FFFFFF' : text },
                        ]}
                      >
                        {tier === 'basic' ? 'Basic' : 'Pro'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: textTertiary }]}>Current Plan</Text>
                <Text style={[styles.infoValue, { color: text }]}>
                  {hasSubscription ? (activeTier === 'basic' ? 'Basic Plan' : 'Pro Plan') : 'Free Plan'}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: textTertiary }]}>Status</Text>
                <Text style={[styles.infoValue, { color: text }]}>{statusLabel}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: textTertiary }]}>Provider</Text>
                <Text style={[styles.infoValue, { color: text }]}>{providerLabel}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: textTertiary }]}>Used</Text>
                <Text style={[styles.infoValue, { color: text }]}>{usagePercent}</Text>
              </View>
              {showRenewal ? (
                <View style={styles.infoRow}>
                  <Text style={[styles.infoLabel, { color: textTertiary }]}>Renewal</Text>
                  <Text style={[styles.infoValue, { color: text }]}>{renewalLabel}</Text>
                </View>
              ) : null}

              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  handleRefresh();
                }}
                style={[styles.refreshButton, { backgroundColor: surfaceElevated }]}
              >
                <RefreshIcon size={16} color={iconStrong} />
                <Text style={[styles.refreshButtonText, { color: text }]}>
                  {checking ? 'Refreshing…' : 'Refresh'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <Text style={[styles.cardTitle, { color: text }]}>Subscription Terms</Text>
              <Text style={[styles.termsBody, { color: textSecondary }]}>
                Subscriptions auto-renew until canceled. Manage in Apple or Stripe settings depending on your provider. Review our policies any time:
              </Text>
              <View style={styles.linkRow}>
                <Pressable onPress={() => void handleOpenUrl(PRIVACY_POLICY_URL)}>
                  <Text style={[styles.linkText, { color: brandBlue }]}>Privacy Policy</Text>
                </Pressable>
                <Pressable onPress={() => void handleOpenUrl(TERMS_OF_USE_URL)}>
                  <Text style={[styles.linkText, { color: brandBlue }]}>Term of Use</Text>
                </Pressable>
              </View>
            </View>

            <TouchableOpacity
              onPress={() => {
                hapticLight();
                void handlePlanAction();
              }}
              disabled={isSubmittingPlan}
              style={[styles.primaryButton, { backgroundColor: brandBlueStrong }]}
            >
              <LockIcon size={14} color="#FFFFFF" />
              <Text style={styles.primaryButtonText}>
                {hasSubscription ? 'Manage Subscription' : `Upgrade to ${selectedProduct?.tier === 'basic' ? 'Basic' : 'Pro'}`}
              </Text>
            </TouchableOpacity>

            {purchasePlatform === 'apple' && restorePurchases ? (
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  void restorePurchases();
                }}
                style={[styles.secondaryButton, { borderColor: border, backgroundColor: surfaceBrandMuted }]}
              >
                <Text style={[styles.secondaryButtonText, { color: text }]}>Restore Purchases</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: text }]}>Account</Text>
            <Text style={[styles.sectionSubtitle, { color: textTertiary }]}>
              Wallet, chat history, and support
            </Text>

            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <Text style={[styles.cardTitle, { color: text }]}>Wallet</Text>
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  void handleCopyWallet();
                }}
                style={[styles.walletRow, { backgroundColor: surfaceElevated }]}
              >
                <Text style={[styles.walletValue, { color: text }]} numberOfLines={1}>
                  {walletAddressDisplayString || 'Wallet unavailable'}
                </Text>
                <CopyIcon size={15} color={iconStrong} />
              </TouchableOpacity>
            </View>

            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <TouchableOpacity
                onPress={handleDeleteAllChats}
                style={[styles.actionRow, { backgroundColor: surfaceElevated }]}
              >
                <View style={styles.actionCopy}>
                  <Text style={[styles.actionTitle, { color: text }]}>Delete all chats</Text>
                  <Text style={[styles.actionBody, { color: textTertiary }]}>
                    Permanently remove your synced chat history.
                  </Text>
                </View>
                <Text style={[styles.actionMeta, { color: destructive }]}>
                  {isDeletingAllChats ? 'Deleting…' : 'Delete'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  void handleOpenUrl(PRYV_SITE_URL);
                }}
                style={[styles.actionRow, { backgroundColor: surfaceElevated }]}
              >
                <View style={styles.actionCopy}>
                  <Text style={[styles.actionTitle, { color: text }]}>Open Pryv site</Text>
                  <Text style={[styles.actionBody, { color: textTertiary }]}>
                    View policies, updates, and the public product site.
                  </Text>
                </View>
                <ChevronDownIcon size={16} color={iconStrong} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={handleLogout}
              style={[styles.signOutButton, { backgroundColor: destructive }]}
            >
              <LogOutIcon size={14} color="#FFFFFF" />
              <Text style={styles.signOutText}>Sign Out</Text>
            </TouchableOpacity>

            <DeleteAccountButton
              userId={userHash}
              walletAddress={account?.address}
              signMessage={
                account?.signMessage
                  ? (message: string) => account.signMessage!({ message })
                  : undefined
              }
            />
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  overlayFill: {
    ...StyleSheet.absoluteFillObject,
  },
  panel: {
    flex: 1,
    paddingHorizontal: 16,
  },
  authFallback: {
    flex: 1,
    borderLeftWidth: 1,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  authBall: {
    marginTop: 56,
    marginBottom: 20,
  },
  authTitle: {
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.9,
    textAlign: 'center',
  },
  authBody: {
    marginTop: 10,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    maxWidth: 280,
    marginBottom: 24,
  },
  panelTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  panelIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  panelIdentityCopy: {
    flex: 1,
  },
  panelTitle: {
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  panelSubtitle: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingTop: 24,
    paddingBottom: 32,
    gap: 24,
  },
  subscriptionFirstSpacing: {
    paddingTop: 12,
  },
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '700',
    letterSpacing: -1.1,
  },
  sectionSubtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  card: {
    borderWidth: 1,
    borderRadius: 28,
    padding: 16,
    gap: 12,
  },
  themeRow: {
    gap: 10,
  },
  themeButton: {
    minHeight: 50,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  themeButtonText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  planToggleRow: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 18,
    gap: 6,
  },
  planToggleButton: {
    flex: 1,
    minHeight: 34,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  planToggleText: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 28,
  },
  infoLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
  infoValue: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'right',
    flexShrink: 1,
  },
  refreshButton: {
    marginTop: 6,
    minHeight: 58,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  refreshButtonText: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  termsBody: {
    fontSize: 15,
    lineHeight: 24,
  },
  linkRow: {
    flexDirection: 'row',
    gap: 24,
    flexWrap: 'wrap',
  },
  linkText: {
    fontSize: 15,
    fontWeight: '600',
  },
  primaryButton: {
    minHeight: 66,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  secondaryButton: {
    minHeight: 54,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '600',
  },
  walletRow: {
    minHeight: 52,
    borderRadius: 18,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  walletValue: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  actionRow: {
    minHeight: 76,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  actionCopy: {
    flex: 1,
    gap: 4,
  },
  actionTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  actionBody: {
    fontSize: 13,
    lineHeight: 18,
  },
  actionMeta: {
    fontSize: 13,
    fontWeight: '700',
  },
  signOutButton: {
    minHeight: 60,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  signOutText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
});
