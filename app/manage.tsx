/**
 * Manage Screen
 * Account settings, subscription, and preferences
 */

import React, { useState } from 'react';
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
} from 'react-native';
import { useRouter } from 'expo-router';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useSubscription } from '@/hooks/useSubscription';
import { useDisconnect } from 'thirdweb/react';
import { useTheme, ThemeMode } from '@/providers/ThemeProvider';
import { Button } from '@/components/ui/Button';
import { LogOutIcon, ChevronDownIcon, SunIcon, MoonIcon, MonitorIcon, CheckIcon } from '@/components/icons';

export default function ManageScreen() {
  const router = useRouter();
  const { account, wallet, user, walletAddressDisplayString } = useAccount();
  const { disconnect } = useDisconnect();
  const { status: subscriptionStatus } = useSubscription({
    userId: account?.address,
  });
  const { themeMode, setThemeMode } = useTheme();
  const [showThemeModal, setShowThemeModal] = useState(false);

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const brandBlue = useThemeColor({}, 'brandBlue');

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
            if (wallet) {
              await disconnect(wallet);
            }
            router.replace('/login');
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

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: border }]}>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={[styles.backButton, { color: brandBlue }]}>← Back</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: text }]}>Settings</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {/* Account Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: text }]}>Account</Text>
          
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
          </View>
        </View>

        {/* Subscription Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: text }]}>Subscription</Text>
          
          <View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
            <View style={styles.cardRow}>
              <Text style={[styles.cardLabel, { color: subtext }]}>Current Plan</Text>
              <View style={styles.tierBadge}>
                <Text style={[styles.tierText, { color: brandBlue }]}>
                  {subscriptionStatus.tier.toUpperCase()}
                </Text>
              </View>
            </View>

            <View style={styles.cardRow}>
              <Text style={[styles.cardLabel, { color: subtext }]}>Status</Text>
              <Text style={[styles.cardValue, { color: text }]}>
                {subscriptionStatus.isActive ? 'Active' : 'Inactive'}
              </Text>
            </View>

            <View style={styles.cardRow}>
              <Text style={[styles.cardLabel, { color: subtext }]}>Balance</Text>
              <Text style={[styles.cardValue, { color: text }]}>
                ${subscriptionStatus.usdLeftInPeriod.toFixed(2)}
              </Text>
            </View>
          </View>

          {subscriptionStatus.tier === 'free' && (
            <Button
              title="Upgrade to Pro"
              variant="default"
              style={[styles.upgradeButton, { backgroundColor: brandBlue }]}
              onPress={() => {
                Alert.alert('Coming Soon', 'Subscription upgrades are coming soon!');
              }}
            />
          )}
        </View>

        {/* Preferences Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: text }]}>Preferences</Text>
          
          <TouchableOpacity
            style={[styles.preferenceRow, { borderBottomColor: border }]}
          >
            <Text style={[styles.preferenceLabel, { color: text }]}>PII Redaction</Text>
            <View style={styles.preferenceRight}>
              <Text style={[styles.preferenceValue, { color: subtext }]}>Off</Text>
              <ChevronDownIcon size={16} color={subtext} />
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.preferenceRow, { borderBottomColor: border }]}
            onPress={() => setShowThemeModal(true)}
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
        </View>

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
          onPress={() => setShowThemeModal(false)}
        >
          <View style={[styles.modalContent, { backgroundColor: card, borderColor: border }]}>
            <Text style={[styles.modalTitle, { color: text }]}>Select Theme</Text>
            
            {(['light', 'dark', 'system'] as ThemeMode[]).map((mode) => (
              <TouchableOpacity
                key={mode}
                style={[styles.themeOption, { borderBottomColor: border }]}
                onPress={() => handleThemeSelect(mode)}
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
  upgradeButton: {
    marginTop: 12,
  },
  preferenceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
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
});

