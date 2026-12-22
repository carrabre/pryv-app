import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { saveBackup } from '@/lib/chat/saveBackup';
import { AccountKeyMigration } from '@/components/chat/AccountKeyMigration';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppleIapDebugPanel } from '@/components/subscriptions/AppleIapDebugPanel';
import {
  ArrowUpRightIcon,
  CheckIcon,
  LogOutIcon,
  LockIcon,
  MoonIcon,
  RefreshIcon,
  SettingsIcon,
  SunIcon,
  XIcon,
} from '@/components/icons';
import { useThemeColor } from '@/hooks/useThemeColor';
import { deleteSignInRecord } from '@/lib/auth/clerkAccount';
import { forgetDeletedAccount, signOutWarning } from '@/lib/chat/accountKeysClient';
import { useAccount } from '@/providers/AccountProvider';
import { useChatHistoryContext } from '@/providers/ChatHistoryProvider';
import { useSubscriptionContext } from '@/providers/SubscriptionProvider';
import { useTheme, type ThemeMode } from '@/providers/ThemeProvider';
import { LottieLoading } from '@/components/LottieLoading';
import {
  APPLE_IAP_ENABLED,
  APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW,
  APPLE_PURCHASE_SYNC_PENDING_MESSAGE,
  isExistingSubscriptionErrorMessage,
  STRIPE_CHECKOUT_ENABLED,
  resolveSubscriptionPurchasePlatform,
  SUBSCRIPTION_PRODUCTS,
  type SubscriptionProduct,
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
import {
  deleteUserAccount,
  describeDeletion,
  handleDeleteAccountError,
  type DeleteAccountResponse,
} from '@/services/accountDeletion';
import { calculateUsagePercentage } from '@/utils/api';
import { formatHumanDate } from '@/utils/time';
import { hapticLight } from '@/utils/haptics';
import { PryvBrandBall } from '@/components/chat/PryvBrandBall';

const PRIVACY_POLICY_URL =
  process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL || 'https://www.pryv.ai/privacy-policy';
const TERMS_OF_USE_URL =
  process.env.EXPO_PUBLIC_TERMS_OF_USE_URL || 'https://www.pryv.ai/terms-of-use';
const PROJECT_SITE_URL =
  process.env.EXPO_PUBLIC_PROJECT_SITE_URL || 'https://www.pryv.ai';

type PanelMode = 'account' | 'subscription';

interface AccountPanelProps {
  mode?: PanelMode;
  onClose: () => void;
  onRequireAuth?: () => void;
  // Stops the prompt in flight and drops pending requests before "Delete all chats".
  onBeforeDeleteAllChats?: () => Promise<void>;
  // Resets the chat open on screen after "Delete all chats": its messages were deleted too, and
  // continuing there would send them back as context and save them again.
  onAfterDeleteAllChats?: () => void;
}

export function resolveAccountPanelPlanCatalog(params: {
  isApplePurchasePlatform: boolean;
  productCatalog: readonly SubscriptionProduct[];
}): readonly SubscriptionProduct[] {
  const { isApplePurchasePlatform, productCatalog } = params;
  if (isApplePurchasePlatform || productCatalog.length > 0) {
    return productCatalog;
  }
  return SUBSCRIPTION_PRODUCTS;
}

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

export function AccountPanel({
  mode = 'account',
  onClose,
  onRequireAuth,
  onBeforeDeleteAllChats,
  onAfterDeleteAllChats,
}: AccountPanelProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const {
    account,
    canSignAuthenticatedRequests,
    isAuthenticated,
    logout,
    refreshUser,
    user,
    userHash,
  } = useAccount();
  const { chatHistory, deleteAllChats, exportEncryptedChatArchive, createRecoveryBackup } = useChatHistoryContext();
  const { themeMode, setThemeMode } = useTheme();
  const {
    appleIapDebugLabel,
    appleIapDebugState,
    error: billingError,
    subscription,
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

  const [isDeletingAllChats, setIsDeletingAllChats] = useState(false);
  const [isExportingChats, setIsExportingChats] = useState(false);
  const [billingActionInFlight, setBillingActionInFlight] = useState<string | null>(null);
  const latestBillingErrorRef = useRef(billingError);
  latestBillingErrorRef.current = billingError;

  const hasSubscription = hasPaidEntitlement(subscriptionStatus);
  const activeTier = getEntitlementTier(subscriptionStatus);
  const provider = getEntitlementProvider(subscriptionStatus);
  const appleLifecycleStatus = getEntitlementLifecycleStatus(subscriptionStatus);
  const purchasePlatform = resolveSubscriptionPurchasePlatform({
    appleIapEnabled: APPLE_IAP_ENABLED,
    platformOs: Platform.OS,
    stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
  });
  const isApplePurchasePlatform = purchasePlatform === 'apple';
  const forceSandboxApplePurchaseFlow =
    isApplePurchasePlatform && APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW;
  const shouldOverrideNonAppleEntitlementForSandboxPurchase =
    forceSandboxApplePurchaseFlow && provider !== 'apple';
  const hasManagedSubscription =
    hasSubscription && !shouldOverrideNonAppleEntitlementForSandboxPurchase;
  const hasVisibleAppleLifecycle =
    provider === 'apple' &&
    hasVisibleAppleEntitlementState(subscriptionStatus);
  const entitlementManagement = getEntitlementManagement(subscriptionStatus);
  const canManageAppleSubscription =
    provider === 'apple' &&
    Boolean(entitlementManagement?.canManage);
  const appleLifecycleNotice = getAppleLifecycleNotice(subscriptionStatus);
  const pendingChange = getPendingEntitlementChange(subscriptionStatus);

  const usageSpent = user?.usdSpentInPeriod ?? subscriptionStatus.usdSpentInPeriod ?? 0;
  const usageMax = user?.maxUsdSpent ?? subscriptionStatus.maxUsdSpent ?? 0;
  const usagePercent = calculateUsagePercentage(usageSpent, usageMax);
  const planCatalog = resolveAccountPanelPlanCatalog({
    isApplePurchasePlatform,
    productCatalog,
  });
  const providerLabel =
    provider === 'apple'
      ? 'Apple'
      : provider === 'stripe'
      ? 'Stripe'
      : 'Not connected';
  const statusLabel = getEntitlementStatusLabel(subscriptionStatus);
  const renewalDetails = getEntitlementRenewalDetails(subscriptionStatus);
  const renewalLabel = formatHumanDate(renewalDetails.primaryTimestamp);
  const cancellationLabel = formatHumanDate(renewalDetails.cancellationTimestamp);
  const appleCancellationNotice = getAppleCancellationNoticeDetails(subscriptionStatus);
  const pendingChangeDateLabel = formatHumanDate(pendingChange?.effectiveAt);
  const pendingChangeNoticeBody = pendingChange?.toTier
    ? pendingChangeDateLabel
      ? `Your ${formatTierName(activeTier)} plan stays active until ${pendingChangeDateLabel}. Apple will switch you to ${formatTierName(pendingChange.toTier)} on that date.`
      : `Apple scheduled a switch from ${formatTierName(activeTier)} to ${formatTierName(pendingChange.toTier)}.`
    : null;
  const showRenewal =
    (hasManagedSubscription || hasVisibleAppleLifecycle) &&
    Boolean(renewalDetails.primaryLabel) &&
    Boolean(renewalLabel);
  const appleCancellationNoticeLabel = formatHumanDate(
    appleCancellationNotice?.accessUntilTimestamp
  );
  const appleCancellationNoticeBody = appleCancellationNoticeLabel
    ? `Your Apple subscription has been canceled. Access continues until ${appleCancellationNoticeLabel}.`
    : 'Your Apple subscription has been canceled. Access continues through the end of the current billing period.';
  const activePlanLabel =
    (hasManagedSubscription || hasVisibleAppleLifecycle) && activeTier === 'basic'
      ? 'Basic Plan'
      : (hasManagedSubscription || hasVisibleAppleLifecycle) && activeTier === 'pro'
      ? 'Pro Plan'
      : 'Free Plan';
  const subscriptionUnavailableInBuild = purchasePlatform === 'none';
  const canRestorePurchases = purchasePlatform === 'apple' && Boolean(restorePurchases);
  const canResubscribeAppleLifecycle =
    provider === 'apple' &&
    (appleLifecycleStatus === 'EXPIRED' ||
      appleLifecycleStatus === 'REVOKED' ||
      appleLifecycleStatus === 'REFUNDED');
  const showManagedBillingState =
    hasManagedSubscription ||
    (hasVisibleAppleLifecycle && !canResubscribeAppleLifecycle);
  const shouldShowApplePlansUnavailable =
    isApplePurchasePlatform &&
    !showManagedBillingState &&
    !checking &&
    planCatalog.length === 0;
  const shouldShowAppleManageRecovery =
    isApplePurchasePlatform &&
    !showManagedBillingState &&
    !subscriptionUnavailableInBuild &&
    Boolean(billingError);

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

  // Stable across renders: AccountKeyMigration signs a storage-state read when it changes.
  const signAccountKeyMessage = useCallback(
    (message: string) => {
      if (!account?.signMessage) throw new Error('Sign in again to continue.');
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
      // Stop the prompt in flight and drop pending ones first, so none re-uploads a deleted chat.
      await onBeforeDeleteAllChats?.();
      await deleteAllChats(userHash);
      onAfterDeleteAllChats?.();
      Alert.alert('All chats deleted', 'Your chat history has been permanently removed.');
    } finally {
      setIsDeletingAllChats(false);
    }
  }, [deleteAllChats, onAfterDeleteAllChats, onBeforeDeleteAllChats, userHash]);

  const handleExportEncryptedChats = useCallback(async () => {
    if (!userHash) {
      Alert.alert('Missing account', 'Reconnect your account to export chat history.');
      return;
    }
    if (!canSignAuthenticatedRequests) {
      Alert.alert('Authentication required', 'Reconnect your account to authorize chat export.');
      return;
    }

    hapticLight();
    setIsExportingChats(true);
    try {
      const payload = await exportEncryptedChatArchive(userHash);
      const exportedAt = new Date(payload.exportedAt ?? payload.exported_at ?? Date.now())
        .toISOString()
        .replace(/[:.]/g, '-');
      await Share.share({
        title: 'Pryv encrypted chat export',
        message: JSON.stringify(
          {
            ...payload,
            filename: `pryv-encrypted-chat-export-${exportedAt}.json`,
          },
          null,
          2
        ),
      });
    } catch (error: any) {
      Alert.alert('Export failed', error?.message || 'Unable to export encrypted chats right now.');
    } finally {
      setIsExportingChats(false);
    }
  }, [canSignAuthenticatedRequests, exportEncryptedChatArchive, userHash]);

  const [backup, setBackup] = useState<{ token: string; recoveryKey: string; owner: string } | null>(null);
  const backupGeneration = useRef(0);
  // The backup's recovery key is masked whenever the app leaves the foreground (inactive included,
  // so it stays out of the app switcher snapshot) until the user shows it again, like the account
  // recovery key. It is never selectable: an explicit copy is cleared after a minute, and when the
  // backup is saved, cancelled or dropped.
  const [backupMasked, setBackupMasked] = useState(false);
  const backupClipboardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backupCopied = useRef(false);
  const clearBackupClipboard = useCallback(() => {
    if (backupClipboardTimer.current) clearTimeout(backupClipboardTimer.current);
    backupClipboardTimer.current = null;
    if (backupCopied.current) {
      backupCopied.current = false;
      void Clipboard.setStringAsync('').catch(() => {});
    }
  }, []);
  const dropBackup = useCallback(() => {
    setBackup(null);
    setBackupMasked(false);
    clearBackupClipboard();
  }, [clearBackupClipboard]);
  const copyBackupKey = useCallback(async (recoveryKey: string) => {
    clearBackupClipboard();
    await Clipboard.setStringAsync(recoveryKey);
    backupCopied.current = true;
    backupClipboardTimer.current = setTimeout(clearBackupClipboard, 60_000);
    Alert.alert('Recovery key copied', 'Paste it into your password manager now. Pryv clears the clipboard in one minute.');
  }, [clearBackupClipboard]);
  useEffect(() => {
    dropBackup();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'inactive' || state === 'background') setBackupMasked(true);
    });
    return () => {
      backupGeneration.current += 1;
      sub.remove();
      clearBackupClipboard();
    };
  }, [clearBackupClipboard, dropBackup, userHash]);

  async function prepareRecoveryBackup() {
    if (!userHash || !canSignAuthenticatedRequests) return;
    const generation = ++backupGeneration.current;
    setIsExportingChats(true);
    try {
      const result = await createRecoveryBackup(userHash);
      if (generation === backupGeneration.current) {
        setBackupMasked(AppState.currentState === 'inactive' || AppState.currentState === 'background');
        setBackup({ ...result, owner: userHash });
      }
    } catch (error) {
      Alert.alert('Backup failed', error instanceof Error ? error.message : 'Unable to prepare archive.');
    } finally {
      setIsExportingChats(false);
    }
  }

  const handleDeleteAllChats = useCallback(() => {
    if (!userHash) {
      Alert.alert('Missing account', 'Reconnect your account to manage chat history.');
      return;
    }
    if (!canSignAuthenticatedRequests) {
      Alert.alert('Authentication required', 'Reconnect your account to authorize chat deletion.');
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

  const hasChats = chatHistory.some((chat) => !chat.isPlaceholder);
  const handleLogout = useCallback(async () => {
    const warning = userHash ? await signOutWarning(userHash, hasChats) : null;
    Alert.alert(
      'Sign out',
      warning ?? 'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: () => {
            void logout()
              .then(() => {
                onClose();
                router.replace('/');
              })
              .catch(() => {
                Alert.alert('Sign out failed', 'Please try again.');
              });
          },
        },
      ]
    );
  }, [hasChats, logout, onClose, router, userHash]);

  const handleRefresh = useCallback(() => {
    const runRefresh = async () => {
      setBillingActionInFlight('refresh');
      try {
        if (canRestorePurchases && restorePurchases) {
          await restorePurchases();
        }
      } catch {
        // Fall through to a normal refresh so the UI can still recover whatever state is available.
      } finally {
        await Promise.allSettled([refresh({ live: true }), refreshUser()]);
        setBillingActionInFlight(null);
      }
    };

    void runRefresh();
  }, [canRestorePurchases, refresh, refreshUser, restorePurchases]);

  const handleRestorePurchases = useCallback(() => {
    const runRestore = async () => {
      if (!canRestorePurchases || !restorePurchases) {
        return;
      }

      if (!isAuthenticated) {
        onRequireAuth?.();
        return;
      }

      if (!canSignAuthenticatedRequests) {
        Alert.alert('Authentication required', 'Reconnect your account before restoring purchases.');
        return;
      }

      setBillingActionInFlight('restore');
      try {
        await restorePurchases();
        await Promise.allSettled([refresh({ live: true }), refreshUser()]);
      } catch (error: any) {
        await Promise.allSettled([refresh({ live: true }), refreshUser()]);
        Alert.alert(
          'Restore failed',
          error?.message || 'Apple could not restore purchases right now. Please try again.'
        );
      } finally {
        setBillingActionInFlight(null);
      }
    };

    void runRestore();
  }, [
    canRestorePurchases,
    canSignAuthenticatedRequests,
    isAuthenticated,
    onRequireAuth,
    refresh,
    refreshUser,
    restorePurchases,
  ]);

  const handlePurchasePlan = useCallback(async (tier: Tier) => {
    if (!isAuthenticated) {
      onRequireAuth?.();
      return;
    }

    if (!canSignAuthenticatedRequests) {
      Alert.alert('Authentication required', 'Reconnect your account before continuing to billing.');
      return;
    }

    if (subscriptionUnavailableInBuild) {
      Alert.alert('Subscriptions unavailable', 'This build cannot start a new subscription.');
      return;
    }

    setBillingActionInFlight(`purchase:${tier}`);
    try {
      const result = await subscribe({ tier });
      if (result === 'error') {
        Alert.alert(
          'Purchase Not Confirmed',
          latestBillingErrorRef.current || APPLE_PURCHASE_SYNC_PENDING_MESSAGE
        );
      }
    } catch (error: any) {
      const message = error?.message || 'Please try again.';
      Alert.alert(
        isExistingSubscriptionErrorMessage(message)
          ? 'Subscription already active'
          : 'Unable to continue',
        message
      );
    } finally {
      setBillingActionInFlight(null);
    }
  }, [
    canSignAuthenticatedRequests,
    isAuthenticated,
    latestBillingErrorRef,
    onRequireAuth,
    subscriptionUnavailableInBuild,
    subscribe,
  ]);

  const handleManagePlan = useCallback(async () => {
    if (!isAuthenticated) {
      onRequireAuth?.();
      return;
    }

    if (!canSignAuthenticatedRequests) {
      Alert.alert('Authentication required', 'Reconnect your account before managing billing.');
      return;
    }

    setBillingActionInFlight('manage');
    try {
      await manageSubscription();
    } catch (error: any) {
      Alert.alert('Unable to continue', error?.message || 'Please try again.');
    } finally {
      setBillingActionInFlight(null);
    }
  }, [
    canSignAuthenticatedRequests,
    isAuthenticated,
    manageSubscription,
    onRequireAuth,
  ]);

  const handleDeleteAccount = useCallback(() => {
    hapticLight();
    if (!userHash) {
      Alert.alert(
        'Missing account',
        'We could not find your account ID. Please sign out and sign back in.'
      );
      return;
    }
    if (!account?.address || !account?.signMessage) {
      Alert.alert(
        'Authentication required',
        'Reconnect your account to authorize account deletion.'
      );
      return;
    }

    const performDeletion = async () => {
      let signOutMessage =
        'You have been securely signed out. Please sign back in to continue using Pryv.';

      const onAccountDeleted = async (_result: DeleteAccountResponse) => {
        await forgetDeletedAccount(userHash);
        await deleteSignInRecord().catch(() => {
          signOutMessage =
            'Your Pryv data is deleted, but your sign-in record is not. To remove it too, sign in again now and delete the account once more.';
        });
        try {
          await logout();
          onClose();
          router.replace('/');
        } catch {
          signOutMessage =
            'Your data was deleted, but we could not sign you out automatically. Please close and reopen the app to finish.';
        }
      };

      try {
        const result = await deleteUserAccount(userHash, {
          walletAddress: account.address,
          signMessage: (message: string) => account.signMessage!({ message }),
          requireConfirmation: true,
        });

        if (!result.success) {
          const partialMessage =
            result.errors?.join('\n') || 'Some data may not have been deleted.';
          Alert.alert(
            'Partial deletion',
            `${partialMessage}\n\nPlease contact support if this persists.`
          );
          return;
        }

        await onAccountDeleted(result);

        const successBody = [describeDeletion(result), signOutMessage].join('\n\n');

        Alert.alert('Account Deleted', successBody, [{ text: 'OK', style: 'default' }], {
          cancelable: false,
        });
      } catch (error) {
        Alert.alert('Deletion Failed', handleDeleteAccountError(error));
      }
    };

    Alert.alert(
      'Delete Account',
      [
        'This will permanently remove your Pryv account, chat history, and all cached data. This action cannot be undone.',
        ...(hasSubscription && !isEntitlementEndingSoon(subscriptionStatus)
          ? [`Your ${providerLabel} subscription is not cancelled by this and stays billed. Cancel it first under Subscription.`]
          : []),
        'Are you absolutely sure?',
      ].join('\n\n'),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Forever',
          style: 'destructive',
          onPress: () => {
            void performDeletion();
          },
        },
      ],
      { cancelable: true }
    );
  }, [account, hasSubscription, logout, onClose, providerLabel, router, subscriptionStatus, userHash]);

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
          <PryvBrandBall size={84} glow={false} style={styles.authBall} />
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
              See plan status, purchase Basic or Pro, and manage billing
            </Text>

            {appleCancellationNotice ? (
              <View
                style={[
                  styles.cancellationNoticeCard,
                  {
                    backgroundColor: surfaceBrandMuted,
                    borderColor: brandBlueStrong,
                  },
                ]}
              >
                <Text style={[styles.cancellationNoticeTitle, { color: text }]}>
                  {appleCancellationNotice.title}
                </Text>
                <Text style={[styles.cancellationNoticeText, { color: textSecondary }]}>
                  {appleCancellationNoticeBody}
                </Text>
              </View>
            ) : null}

            {!appleCancellationNotice && appleLifecycleNotice ? (
              <View
                style={[
                  styles.cancellationNoticeCard,
                  {
                    backgroundColor: surfaceBrandMuted,
                    borderColor: brandBlueStrong,
                  },
                ]}
              >
                <Text style={[styles.cancellationNoticeTitle, { color: text }]}>
                  {appleLifecycleNotice.title}
                </Text>
                <Text style={[styles.cancellationNoticeText, { color: textSecondary }]}>
                  {appleLifecycleNotice.body}
                </Text>
              </View>
            ) : null}

            {pendingChangeNoticeBody ? (
              <View
                style={[
                  styles.cancellationNoticeCard,
                  {
                    backgroundColor: surfaceBrandMuted,
                    borderColor: brandBlueStrong,
                  },
                ]}
              >
                <Text style={[styles.cancellationNoticeTitle, { color: text }]}>
                  Scheduled plan change
                </Text>
                <Text style={[styles.cancellationNoticeText, { color: textSecondary }]}>
                  {pendingChangeNoticeBody}
                </Text>
              </View>
            ) : null}

            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: textTertiary }]}>Current Plan</Text>
                <Text style={[styles.infoValue, { color: text }]}>{activePlanLabel}</Text>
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
                  <Text style={[styles.infoLabel, { color: textTertiary }]}>
                    {renewalDetails.primaryLabel}
                  </Text>
                  <Text style={[styles.infoValue, { color: text }]}>{renewalLabel}</Text>
                </View>
              ) : null}
              {cancellationLabel ? (
                <View style={styles.infoRow}>
                  <Text style={[styles.infoLabel, { color: textTertiary }]}>Cancels on</Text>
                  <Text style={[styles.infoValue, { color: text }]}>{cancellationLabel}</Text>
                </View>
              ) : null}

              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  handleRefresh();
                }}
                disabled={Boolean(billingActionInFlight)}
                style={[styles.refreshButton, { backgroundColor: surfaceElevated }]}
              >
                {billingActionInFlight === 'refresh' ? (
                  <LottieLoading size={24} />
                ) : (
                  <RefreshIcon size={16} color={iconStrong} />
                )}
                <Text style={[styles.refreshButtonText, { color: text }]}>
                  {checking || billingActionInFlight === 'refresh'
                    ? 'Refreshing…'
                    : 'Refresh'}
                </Text>
              </TouchableOpacity>
              {canRestorePurchases ? (
                <TouchableOpacity
                  onPress={() => {
                    hapticLight();
                    handleRestorePurchases();
                  }}
                  disabled={Boolean(billingActionInFlight)}
                  style={[
                    styles.restoreButton,
                    { backgroundColor: background, borderColor: border },
                    Boolean(billingActionInFlight) && styles.planActionButtonDisabled,
                  ]}
                >
                  {billingActionInFlight === 'restore' ? (
                    <LottieLoading size={24} />
                  ) : (
                    <RefreshIcon size={16} color={iconStrong} />
                  )}
                  <Text style={[styles.restoreButtonText, { color: text }]}>
                    {billingActionInFlight === 'restore'
                      ? 'Restoring…'
                      : 'Restore Purchases'}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {billingError ? (
              <View
                style={[
                  styles.providerNoticeCard,
                  { borderColor: destructive, backgroundColor: background },
                ]}
              >
                <Text style={[styles.providerNoticeTitle, { color: text }]}>
                  Billing needs attention
                </Text>
                <Text style={[styles.providerNoticeText, { color: textSecondary }]}>
                  {billingError}
                </Text>
                {appleIapDebugLabel ? (
                  <Text style={[styles.providerNoticeMeta, { color: textTertiary }]}>
                    {appleIapDebugLabel}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {shouldOverrideNonAppleEntitlementForSandboxPurchase ? (
              <View
                style={[
                  styles.providerNoticeCard,
                  { borderColor: brandBlueStrong, backgroundColor: surfaceBrandMuted },
                ]}
              >
                <Text style={[styles.providerNoticeTitle, { color: text }]}>
                  Sandbox Apple IAP testing
                </Text>
                <Text style={[styles.providerNoticeText, { color: textSecondary }]}>
                  This debug build ignores non-Apple paid entitlements for Apple purchase buttons.
                </Text>
              </View>
            ) : null}

            <AppleIapDebugPanel
              accountAddress={account?.address}
              billingError={billingError}
              canSignAuthenticatedRequests={canSignAuthenticatedRequests}
              checking={checking}
              debugLabel={appleIapDebugLabel}
              debugState={appleIapDebugState}
              isAuthenticated={isAuthenticated}
              loading={Boolean(billingActionInFlight)}
              onRefresh={handleRefresh}
              onRestore={canRestorePurchases ? restorePurchases : undefined}
              productCatalog={productCatalog}
              subscription={subscription ?? subscriptionStatus}
              userId={userHash}
            />

            {(provider === 'apple' ? canManageAppleSubscription : showManagedBillingState) ||
            shouldShowAppleManageRecovery ? (
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  void handleManagePlan();
                }}
                disabled={Boolean(billingActionInFlight)}
                style={[
                  styles.primaryButton,
                  { backgroundColor: brandBlueStrong },
                  Boolean(billingActionInFlight) && styles.planActionButtonDisabled,
                ]}
              >
                <LockIcon size={14} color="#FFFFFF" />
                <Text style={styles.primaryButtonText}>
                  {billingActionInFlight === 'manage'
                    ? 'Opening billing…'
                    : shouldShowAppleManageRecovery
                    ? 'Manage on Apple'
                    : provider === 'apple'
                    ? entitlementManagement?.label ?? 'Manage on Apple'
                    : 'Manage Subscription'}
                </Text>
              </TouchableOpacity>
            ) : null}

            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <Text style={[styles.cardTitle, { color: text }]}>
                {showManagedBillingState ? 'Current billing setup' : 'Available plans'}
              </Text>
              <Text style={[styles.termsBody, { color: textSecondary }]}>
                {showManagedBillingState
                  ? provider === 'apple'
                    ? 'Your current plan is managed through Apple In-App Purchase. Plan switching is locked here; use Apple subscription management for changes.'
                    : provider === 'stripe'
                    ? 'This account is billed through Stripe. New Apple purchases are disabled here so billing stays on one provider.'
                    : 'Your current paid access is already active on this account.'
                  : subscriptionUnavailableInBuild
                  ? 'This build cannot start a new subscription right now.'
                  : shouldShowApplePlansUnavailable
                  ? 'Pryv could not load any backend-approved App Store subscriptions for this device yet. Pull to refresh or try again later.'
                  : isApplePurchasePlatform
                  ? 'Choose the Apple subscription you want to purchase. Both buttons use the existing StoreKit flow.'
                  : 'Choose the plan you want to purchase for this account.'}
              </Text>

              <View style={styles.planCardColumn}>
                {shouldShowApplePlansUnavailable ? (
                  <View
                    style={[
                      styles.providerNoticeCard,
                      { borderColor: border, backgroundColor: surfaceElevated },
                    ]}
                  >
                    <Text style={[styles.providerNoticeTitle, { color: text }]}>
                      Apple plans unavailable
                    </Text>
                    <Text style={[styles.providerNoticeText, { color: textSecondary }]}>
                      Pryv could not load any backend-approved App Store subscriptions for this
                      device. Pull to refresh or try again later.
                    </Text>
                  </View>
                ) : (
                  planCatalog.map((plan) => {
                    const isCurrentPlan = showManagedBillingState && activeTier === plan.tier;
                    const planStatusLabel = isCurrentPlan
                      ? provider === 'apple'
                        ? 'Current Apple Plan'
                        : provider === 'stripe'
                        ? 'Current Plan on Stripe'
                        : 'Current Plan'
                      : hasSubscription
                      ? provider === 'apple'
                        ? 'Managed in Apple'
                        : provider === 'stripe'
                        ? 'Managed in Stripe'
                        : 'Not Active'
                      : showManagedBillingState
                      ? provider === 'apple'
                        ? 'Managed in Apple'
                        : 'Not Active'
                      : 'Available Now';
                    const isPurchaseDisabled =
                      Boolean(billingActionInFlight) ||
                      showManagedBillingState ||
                      !canSignAuthenticatedRequests ||
                      subscriptionUnavailableInBuild;

                    return (
                      <View
                        key={plan.tier}
                        style={[
                          styles.subscriptionPlanCard,
                          { backgroundColor: surfaceElevated, borderColor: border },
                          isCurrentPlan && {
                            borderColor: brandBlueStrong,
                            backgroundColor: surfaceBrandMuted,
                          },
                        ]}
                      >
                        <View style={styles.subscriptionPlanHeader}>
                          <View style={styles.subscriptionPlanCopy}>
                            <Text style={[styles.subscriptionPlanTitle, { color: text }]}>
                              {plan.tier === 'basic' ? 'Pryv Basic' : 'Pryv Pro'}
                            </Text>
                            <Text style={[styles.subscriptionPlanPrice, { color: brandBlue }]}>
                              {plan.formattedPrice}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.planStatePill,
                              {
                                backgroundColor: isCurrentPlan ? brandBlueStrong : 'transparent',
                                borderColor: isCurrentPlan ? brandBlueStrong : border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.planStateText,
                                { color: isCurrentPlan ? '#FFFFFF' : textSecondary },
                              ]}
                            >
                              {planStatusLabel}
                            </Text>
                          </View>
                        </View>

                        <Text
                          style={[styles.subscriptionPlanSubtitle, { color: textSecondary }]}
                        >
                          {plan.subtitle}
                        </Text>

                        <View style={styles.featureList}>
                          {plan.features.map((feature) => (
                            <Text
                              key={feature}
                              style={[styles.featureText, { color: textSecondary }]}
                            >
                              • {feature}
                            </Text>
                          ))}
                        </View>

                        {!showManagedBillingState ? (
                          <TouchableOpacity
                            onPress={() => {
                              hapticLight();
                              void handlePurchasePlan(plan.tier);
                            }}
                            disabled={isPurchaseDisabled}
                            style={[
                              styles.planActionButton,
                              { backgroundColor: brandBlueStrong },
                              isPurchaseDisabled && styles.planActionButtonDisabled,
                            ]}
                          >
                            <LockIcon size={14} color="#FFFFFF" />
                            <Text style={styles.planActionButtonText}>
                              {billingActionInFlight === `purchase:${plan.tier}`
                                ? 'Opening purchase…'
                                : `Purchase ${plan.tier === 'basic' ? 'Basic' : 'Pro'}`}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </View>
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

          </View>

          <TouchableOpacity
            onPress={handleLogout}
            style={[styles.signOutButton, { backgroundColor: destructive }]}
          >
            <LogOutIcon size={14} color="#FFFFFF" />
            <Text style={styles.signOutText}>Sign Out</Text>
          </TouchableOpacity>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: text }]}>Account</Text>
            <Text style={[styles.sectionSubtitle, { color: textTertiary }]}>
              Chat history and support
            </Text>

            <View style={[styles.card, { backgroundColor: background, borderColor: border }]}>
              <TouchableOpacity
                onPress={handleExportEncryptedChats}
                disabled={isExportingChats}
                style={[
                  styles.actionRow,
                  { backgroundColor: surfaceElevated },
                  isExportingChats && styles.planActionButtonDisabled,
                ]}
              >
                <View style={styles.actionCopy}>
                  <Text style={[styles.actionTitle, { color: text }]}>Export encrypted archive</Text>
                  <Text style={[styles.actionBody, { color: textTertiary }]}>
                    Share a signed encrypted backup of your synced chat data.
                  </Text>
                </View>
                <Text style={[styles.actionMeta, { color: brandBlue }]}>
                  {isExportingChats ? 'Exporting…' : 'Export'}
                </Text>
              </TouchableOpacity>

              {backup && backup.owner === userHash ? (
                <View style={[styles.actionCopy, { padding: 16 }]}>
                  <Text style={[styles.actionTitle, { color: text }]}>Save your recovery key separately</Text>
                  <Text style={[styles.actionBody, { color: textTertiary }]}>
                    Anyone with this key and the backup can read your chats. A lost key cannot be recovered.
                  </Text>
                  {backupMasked ? (
                    <TouchableOpacity onPress={() => setBackupMasked(false)}>
                      <Text style={{ color: brandBlue, marginVertical: 12 }}>Show recovery key</Text>
                    </TouchableOpacity>
                  ) : (
                    <>
                      <Text style={{ color: text, marginVertical: 12 }}>{backup.recoveryKey}</Text>
                      <TouchableOpacity onPress={() => void copyBackupKey(backup.recoveryKey).catch(() => {})}>
                        <Text style={{ color: brandBlue }}>Copy recovery key</Text>
                      </TouchableOpacity>
                    </>
                  )}
                  <TouchableOpacity onPress={async () => {
                    try {
                      await saveBackup(backup.token);
                      dropBackup();
                    } catch {
                      Alert.alert('Backup not saved', 'Prepare the backup again or choose another destination.');
                    }
                  }}>
                    <Text style={{ color: brandBlue }}>I saved the key · Save encrypted file</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={dropBackup}><Text style={{ color: text }}>Cancel</Text></TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity onPress={prepareRecoveryBackup} disabled={isExportingChats || !canSignAuthenticatedRequests}
                  style={[styles.actionRow, { backgroundColor: surfaceElevated }]}>
                  <View style={styles.actionCopy}>
                    <Text style={[styles.actionTitle, { color: text }]}>Create offline recovery backup</Text>
                    <Text style={[styles.actionBody, { color: textTertiary }]}>Open this copy with a recovery key, even without signing in.</Text>
                  </View>
                </TouchableOpacity>
              )}

              <TouchableOpacity onPress={() => router.push('/recovery')} style={styles.actionRow}>
                <Text style={[styles.actionTitle, { color: text }]}>Open offline backup</Text>
              </TouchableOpacity>
              {userHash && account?.address && user?.encryptedChatV2Enabled && canSignAuthenticatedRequests ? (
                <AccountKeyMigration
                  userHash={userHash}
                  walletAddress={account.address}
                  signMessage={signAccountKeyMessage}
                />
              ) : null}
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
                onPress={handleDeleteAccount}
                style={[styles.actionRow, { backgroundColor: surfaceElevated }]}
              >
                <View style={styles.actionCopy}>
                  <Text style={[styles.actionTitle, { color: text }]}>Delete my account</Text>
                  <Text style={[styles.actionBody, { color: textTertiary }]}>
                    Permanently remove your Pryv account, billing, and synced data.
                  </Text>
                </View>
                <Text style={[styles.actionMeta, { color: destructive }]}>Delete</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  void handleOpenUrl(PROJECT_SITE_URL);
                }}
                style={[styles.actionRow, { backgroundColor: surfaceElevated }]}
              >
                <View style={styles.actionCopy}>
                  <Text style={[styles.actionTitle, { color: text }]}>Open Pryv site</Text>
                  <Text style={[styles.actionBody, { color: textTertiary }]}>
                    View policies, updates, and the public product site.
                  </Text>
                </View>
                <ArrowUpRightIcon size={16} color={iconStrong} />
              </TouchableOpacity>
            </View>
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
  providerNoticeCard: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 16,
    gap: 6,
  },
  cancellationNoticeCard: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 16,
    gap: 6,
  },
  cancellationNoticeTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  cancellationNoticeText: {
    fontSize: 14,
    lineHeight: 20,
  },
  providerNoticeTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  providerNoticeText: {
    fontSize: 14,
    lineHeight: 20,
  },
  providerNoticeMeta: {
    fontSize: 12,
    lineHeight: 16,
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
  restoreButton: {
    minHeight: 52,
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  restoreButtonText: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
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
  planCardColumn: {
    gap: 12,
  },
  subscriptionPlanCard: {
    borderWidth: 1,
    borderRadius: 22,
    padding: 14,
    gap: 12,
  },
  subscriptionPlanHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  subscriptionPlanCopy: {
    flex: 1,
    gap: 4,
  },
  subscriptionPlanTitle: {
    fontSize: 19,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subscriptionPlanPrice: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  subscriptionPlanSubtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  planStatePill: {
    minHeight: 30,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planStateText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  featureList: {
    gap: 6,
  },
  featureText: {
    fontSize: 13,
    lineHeight: 18,
  },
  planActionButton: {
    minHeight: 52,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  planActionButtonDisabled: {
    opacity: 0.55,
  },
  planActionButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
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
