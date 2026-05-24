import React, { useMemo, useState } from 'react';
import {
  Alert,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { useThemeColor } from '@/hooks/useThemeColor';
import type { SubscriptionStatus } from '@/services/stripeService';
import type {
  AppleIapDebugEntry,
  AppleIapDebugState,
} from '@/subscriptions/appleIapDebug';
import {
  APPLE_IAP_DEBUG_PANEL_ENABLED,
  APPLE_IAP_ENABLED,
  APPLE_IAP_ENVIRONMENT_IS_EXPLICIT,
  APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW,
  DEFAULT_APPLE_ENVIRONMENT,
  STRIPE_CHECKOUT_ENABLED,
  resolveSubscriptionApiTarget,
  resolveSubscriptionPurchasePlatform,
  type SubscriptionProduct,
} from '@/subscriptions/constants';

interface AppleIapDebugPanelProps {
  accountAddress?: string | null;
  billingError?: string | null;
  canSignAuthenticatedRequests?: boolean;
  checking?: boolean;
  debugLabel?: string | null;
  debugState?: AppleIapDebugState | null;
  isAuthenticated?: boolean;
  loading?: boolean;
  onRefresh?: () => Promise<void> | void;
  onRestore?: () => Promise<void> | void;
  productCatalog?: readonly SubscriptionProduct[];
  subscription?: SubscriptionStatus | null;
  userId?: string | null;
}

const compactId = (value?: string | null) => {
  const normalized = String(value ?? '').trim();
  if (!normalized) {
    return 'missing';
  }
  if (normalized.length <= 14) {
    return `${normalized} (len:${normalized.length})`;
  }
  return `${normalized.slice(0, 8)}...${normalized.slice(-4)} (len:${normalized.length})`;
};

const formatValue = (value: unknown): string => {
  if (value == null || value === '') {
    return 'none';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (value > 1_000_000_000_000) {
      return `${new Date(value).toISOString()} (${value})`;
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.length ? value.join(', ') : 'empty';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
};

const sortEventTimestampDesc = (
  left: AppleIapDebugEntry,
  right: AppleIapDebugEntry
) => Date.parse(right.timestamp) - Date.parse(left.timestamp);

export function AppleIapDebugPanel({
  accountAddress,
  billingError,
  canSignAuthenticatedRequests,
  checking,
  debugLabel,
  debugState,
  isAuthenticated,
  loading,
  onRefresh,
  onRestore,
  productCatalog = [],
  subscription,
  userId,
}: AppleIapDebugPanelProps) {
  const background = useThemeColor({}, 'surfaceElevated');
  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const destructive = useThemeColor({}, 'destructive');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const textTertiary = useThemeColor({}, 'textTertiary');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const apiTarget = useMemo(() => resolveSubscriptionApiTarget(), []);
  const purchasePlatform = useMemo(
    () =>
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: APPLE_IAP_ENABLED,
        platformOs: Platform.OS,
        stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
      }),
    []
  );
  const subscriptionRecord = (subscription ?? {}) as Record<string, unknown>;
  const eventEntries = useMemo(
    () => [...(debugState?.entries ?? [])].sort(sortEventTimestampDesc).slice(0, 14),
    [debugState?.entries]
  );

  const debugPayload = useMemo(
    () => ({
      capturedAt: new Date().toISOString(),
      build: {
        platform: Platform.OS,
        dev: typeof __DEV__ !== 'undefined' ? __DEV__ : false,
        appleIapEnabled: APPLE_IAP_ENABLED,
        appleIapDebugPanelEnabled: APPLE_IAP_DEBUG_PANEL_ENABLED,
        appleEnvironment: DEFAULT_APPLE_ENVIRONMENT,
        appleEnvironmentExplicit: APPLE_IAP_ENVIRONMENT_IS_EXPLICIT,
        sandboxForcePurchaseFlow: APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW,
        stripeCheckoutEnabled: STRIPE_CHECKOUT_ENABLED,
        purchasePlatform,
        apiBaseUrl: apiTarget.baseUrl || 'missing',
        apiHost: apiTarget.host,
        apiTarget: apiTarget.target,
        apiTargetMissing: apiTarget.isMissing,
        apiTargetLoopback: apiTarget.isLoopback,
      },
      account: {
        isAuthenticated: Boolean(isAuthenticated),
        hasUserId: Boolean(userId),
        userRef: compactId(userId),
        hasWalletAddress: Boolean(accountAddress),
        walletRef: compactId(accountAddress),
        canSignAuthenticatedRequests: Boolean(canSignAuthenticatedRequests),
      },
      requestState: {
        checking: Boolean(checking),
        loading: Boolean(loading),
        billingError: billingError || null,
      },
      subscription: {
        hasSubscription: subscription?.hasSubscription ?? false,
        provider: subscription?.provider,
        status: subscription?.status,
        lifecycleStatus:
          subscription?.lifecycleStatus ?? subscription?.lifecycle_status,
        uiState: subscription?.uiState ?? subscription?.ui_state,
        tier: subscription?.tier,
        productId: subscription?.productId,
        planId: subscription?.planId,
        subscriptionRef: compactId(subscription?.subscriptionId),
        access: subscription?.access,
        isActive: subscription?.isActive,
        willAutoRenew:
          subscription?.willAutoRenew ?? subscription?.will_auto_renew,
        currentPeriodStart: subscription?.currentPeriodStart,
        currentPeriodEnd: subscription?.currentPeriodEnd,
        expiresAt: subscription?.expiresAt,
        renewsAt: subscription?.renewsAt,
        endedAt: subscription?.endedAt,
        updatedAt: subscription?.updatedAt,
        appleEnvironmentMismatch: subscriptionRecord.apple_environment_mismatch,
        requestedAppleEnvironment:
          subscriptionRecord.requested_apple_environment ??
          subscriptionRecord.requestedAppleEnvironment,
        storedAppleEnvironment:
          subscriptionRecord.stored_apple_environment ??
          subscriptionRecord.storedAppleEnvironment,
      },
      productCatalog: productCatalog.map((product) => ({
        tier: product.tier,
        productId: product.productId,
        title: product.title,
        price: product.formattedPrice,
      })),
      appleDebug: {
        label: debugLabel,
        current: debugState
          ? {
              sessionId: debugState.sessionId,
              step: debugState.step,
              level: debugState.level,
            }
          : null,
        events: eventEntries,
      },
    }),
    [
      accountAddress,
      apiTarget,
      billingError,
      canSignAuthenticatedRequests,
      checking,
      debugLabel,
      debugState,
      eventEntries,
      isAuthenticated,
      loading,
      productCatalog,
      purchasePlatform,
      subscription,
      subscriptionRecord.apple_environment_mismatch,
      subscriptionRecord.requested_apple_environment,
      subscriptionRecord.requestedAppleEnvironment,
      subscriptionRecord.stored_apple_environment,
      subscriptionRecord.storedAppleEnvironment,
      userId,
    ]
  );

  if (!APPLE_IAP_DEBUG_PANEL_ENABLED) {
    return null;
  }

  const runPanelAction = async (
    actionId: string,
    action?: () => Promise<void> | void
  ) => {
    if (!action) {
      return;
    }
    setBusyAction(actionId);
    try {
      await action();
    } catch (error: any) {
      Alert.alert('Debug action failed', error?.message || 'Action failed');
    } finally {
      setBusyAction(null);
    }
  };

  const copyDiagnostics = async () => {
    await Clipboard.setStringAsync(JSON.stringify(debugPayload, null, 2));
    Alert.alert('Copied', 'Apple IAP diagnostics copied.');
  };

  const renderRow = (label: string, value: unknown) => (
    <View style={styles.row} key={label}>
      <Text style={[styles.rowLabel, { color: textTertiary }]}>{label}</Text>
      <Text selectable style={[styles.rowValue, { color: text }]}>
        {formatValue(value)}
      </Text>
    </View>
  );

  return (
    <View style={[styles.card, { backgroundColor: background, borderColor: brandBlue }]}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={[styles.title, { color: text }]}>Apple IAP Debug</Text>
          <Text style={[styles.subtitle, { color: textSecondary }]}>
            Enabled by EXPO_PUBLIC_APPLE_IAP_DEBUG_PANEL
          </Text>
        </View>
        <View
          style={[
            styles.levelPill,
            {
              borderColor:
                debugState?.level === 'error' ? destructive : brandBlue,
            },
          ]}
        >
          <Text
            style={[
              styles.levelText,
              {
                color:
                  debugState?.level === 'error' ? destructive : brandBlue,
              },
            ]}
          >
            {debugState?.level ?? 'idle'}
          </Text>
        </View>
      </View>

      <View style={[styles.section, { borderColor: border }]}>
        <Text style={[styles.sectionTitle, { color: text }]}>Build</Text>
        {renderRow('Store env', DEFAULT_APPLE_ENVIRONMENT)}
        {renderRow('Env explicit', APPLE_IAP_ENVIRONMENT_IS_EXPLICIT)}
        {renderRow('API target', apiTarget.baseUrl || 'missing')}
        {renderRow('API host', apiTarget.target)}
        {renderRow('Purchase platform', purchasePlatform)}
        {renderRow('Apple IAP enabled', APPLE_IAP_ENABLED)}
        {renderRow('Sandbox force flow', APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW)}
      </View>

      <View style={[styles.section, { borderColor: border }]}>
        <Text style={[styles.sectionTitle, { color: text }]}>Account</Text>
        {renderRow('Authenticated', Boolean(isAuthenticated))}
        {renderRow('User ref', compactId(userId))}
        {renderRow('Wallet ref', compactId(accountAddress))}
        {renderRow('Can sign', Boolean(canSignAuthenticatedRequests))}
        {renderRow('Checking', Boolean(checking))}
        {renderRow('Loading', Boolean(loading))}
        {billingError ? renderRow('Billing error', billingError) : null}
      </View>

      <View style={[styles.section, { borderColor: border }]}>
        <Text style={[styles.sectionTitle, { color: text }]}>Backend Entitlement</Text>
        {renderRow('Has access', subscription?.hasSubscription ?? false)}
        {renderRow('Provider', subscription?.provider)}
        {renderRow('Status', subscription?.status)}
        {renderRow(
          'Lifecycle',
          subscription?.lifecycleStatus ?? subscription?.lifecycle_status
        )}
        {renderRow('UI state', subscription?.uiState ?? subscription?.ui_state)}
        {renderRow('Tier', subscription?.tier)}
        {renderRow('Product', subscription?.productId ?? subscription?.planId)}
        {renderRow('Subscription ref', compactId(subscription?.subscriptionId))}
        {renderRow('Period end', subscription?.currentPeriodEnd)}
        {renderRow('Expires', subscription?.expiresAt)}
        {renderRow('Updated', subscription?.updatedAt)}
        {renderRow('Will renew', subscription?.willAutoRenew ?? subscription?.will_auto_renew)}
        {renderRow('Env mismatch', subscriptionRecord.apple_environment_mismatch)}
        {renderRow(
          'Requested env',
          subscriptionRecord.requested_apple_environment ??
            subscriptionRecord.requestedAppleEnvironment
        )}
        {renderRow(
          'Stored env',
          subscriptionRecord.stored_apple_environment ??
            subscriptionRecord.storedAppleEnvironment
        )}
      </View>

      <View style={[styles.section, { borderColor: border }]}>
        <Text style={[styles.sectionTitle, { color: text }]}>StoreKit Products</Text>
        {renderRow('Catalog count', productCatalog.length)}
        {productCatalog.length
          ? productCatalog.map((product) =>
              renderRow(
                product.tier,
                `${product.productId} / ${product.formattedPrice}`
              )
            )
          : renderRow('Products', 'none loaded')}
      </View>

      <View style={[styles.section, { borderColor: border }]}>
        <Text style={[styles.sectionTitle, { color: text }]}>Latest IAP Events</Text>
        {debugLabel ? renderRow('Current debug ID', debugLabel) : null}
        {eventEntries.length ? (
          eventEntries.map((entry) => (
            <View key={entry.id} style={styles.eventBlock}>
              <Text style={[styles.eventTitle, { color: text }]}>
                {entry.step}
              </Text>
              <Text style={[styles.eventMeta, { color: textTertiary }]}>
                {entry.level} / {entry.timestamp} / {entry.sessionId}
              </Text>
              {entry.details ? (
                <Text selectable style={[styles.eventDetails, { color: textSecondary }]}>
                  {JSON.stringify(entry.details, null, 2)}
                </Text>
              ) : null}
            </View>
          ))
        ) : (
          <Text style={[styles.eventMeta, { color: textTertiary }]}>
            No Apple IAP events recorded yet. Tap Refresh or Restore.
          </Text>
        )}
      </View>

      <View style={styles.actionRow}>
        <TouchableOpacity
          onPress={() => void copyDiagnostics()}
          style={[styles.actionButton, { borderColor: brandBlue }]}
        >
          <Text style={[styles.actionText, { color: brandBlue }]}>Copy Debug JSON</Text>
        </TouchableOpacity>
        {onRefresh ? (
          <TouchableOpacity
            onPress={() => void runPanelAction('refresh', onRefresh)}
            disabled={Boolean(busyAction)}
            style={[
              styles.actionButton,
              { borderColor: brandBlue },
              busyAction && styles.disabled,
            ]}
          >
            <Text style={[styles.actionText, { color: brandBlue }]}>
              {busyAction === 'refresh' ? 'Refreshing...' : 'Live Refresh'}
            </Text>
          </TouchableOpacity>
        ) : null}
        {onRestore ? (
          <TouchableOpacity
            onPress={() => void runPanelAction('restore', onRestore)}
            disabled={Boolean(busyAction)}
            style={[
              styles.actionButton,
              { borderColor: brandBlue },
              busyAction && styles.disabled,
            ]}
          >
            <Text style={[styles.actionText, { color: brandBlue }]}>
              {busyAction === 'restore' ? 'Restoring...' : 'Restore'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    marginHorizontal: 16,
    marginVertical: 8,
    padding: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  headerCopy: {
    flex: 1,
    gap: 4,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 16,
  },
  levelPill: {
    minHeight: 28,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelText: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  section: {
    borderTopWidth: 1,
    paddingTop: 10,
    gap: 6,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  rowLabel: {
    width: 112,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  rowValue: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  eventBlock: {
    gap: 4,
  },
  eventTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  eventMeta: {
    fontSize: 11,
    lineHeight: 15,
  },
  eventDetails: {
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 10,
    lineHeight: 14,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionButton: {
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.55,
  },
});
