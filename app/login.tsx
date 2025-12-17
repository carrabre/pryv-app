/**
 * Login Screen
 * Wallet connection and authentication
 */

import React, { useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  StatusBar,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { ConnectEmbed } from 'thirdweb/react';
import { client, walletRedirectUrl } from '@/lib/thirdweb';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { inAppWallet } from 'thirdweb/wallets/in-app';
import { createWallet } from 'thirdweb/wallets';
import { PryvLogo } from '@/components/PryvLogo';
import { LoadingScreen } from '@/components/LoadingScreen';
import { hapticLight } from '@/utils/haptics';

const wallets = [
  inAppWallet({
    auth: {
      options: ['google', 'apple', 'facebook', 'email', 'x', 'telegram'],
      // Force a single redirect URL across the app so the Thirdweb allowlist is consistent
      redirectUrl: walletRedirectUrl,
    },
    // smartAccount: {
    //   chain: baseSepolia,
    //   sponsorGas: true,
    // },
  }),
  createWallet('io.metamask'),
  createWallet('com.coinbase.wallet'),
];

export default function LoginScreen() {
  const router = useRouter();
  const { colorScheme } = useTheme();
  const { isAuthenticated, isLoading } = useAccount();
  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const brandBlue = useThemeColor({}, 'brandBlue');

  useFocusEffect(
    useCallback(() => {
      hapticLight();
    }, [])
  );

  // Navigate to chat when authenticated
  useEffect(() => {
    if (isAuthenticated) {
      console.log('✅ [LOGIN] Authentication successful! Redirecting to chat...');
      console.log('👤 [LOGIN] User authenticated');

      router.replace('/chat');
    } else {
      console.log('🔐 [LOGIN] User not authenticated, showing login screen');
    }
  }, [isAuthenticated, router]);

  // Show branded loading animation while we finish auth and route to beta gate/chat
  if (isAuthenticated) {
    return <LoadingScreen />;
  }

  const showAuthProgress = isLoading;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      <StatusBar
        barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'}
      />
      <View style={styles.content}>
        {/* Logo and title */}
        <View style={styles.header}>
          <PryvLogo size={120} style={styles.logo} />
          {/* <Text style={[styles.title, { color: brandBlue }]}>PRYV</Text> */}
          <Text style={[styles.subtitle, { color: text }]}>
            Privately chat with state of the art models
          </Text>
        </View>

        {/* Connect wallet */}
        <View style={styles.connectContainer}>
          {showAuthProgress ? (
            <View style={styles.inlineNotice}>
              <Text style={[styles.noticeText, { color: brandBlue }]}>
                Finishing sign-in...
              </Text>
            </View>
          ) : null}
          <ConnectEmbed
            client={client}
            theme={colorScheme || 'dark'}
            wallets={wallets}
            showThirdwebBranding={false}
          />
        </View>

        {/* Footer */}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 60,
    paddingBottom: 40,
  },
  header: {
    alignItems: 'center',
    marginBottom: 48,
  },
  logo: {
    width: 120,
    height: 120,
    marginBottom: 16,
  },
  title: {
    fontSize: 48,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 18,
    opacity: 0.7,
  },
  connectContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  inlineNotice: {
    alignItems: 'center',
    marginBottom: 12,
  },
  noticeText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
