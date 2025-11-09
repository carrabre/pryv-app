/**
 * Login Screen
 * Wallet connection and authentication
 */

import React, { useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  StatusBar,
} from 'react-native';
import { useRouter } from 'expo-router';
import { ConnectEmbed } from 'thirdweb/react';
import { client } from '@/constants/thirdweb';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { inAppWallet } from 'thirdweb/wallets/in-app';
import { createWallet } from 'thirdweb/wallets';
import { baseSepolia } from 'thirdweb/chains';
import { PryvLogo } from '@/components/PryvLogo';

const wallets = [
  inAppWallet({
    auth: {
      options: ['google', 'apple', 'facebook', 'email', 'x', 'telegram'],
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
  const { isAuthenticated } = useAccount();
  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const brandBlue = useThemeColor({}, 'brandBlue');

  // Navigate to beta waitlist when authenticated
  useEffect(() => {
    if (isAuthenticated) {
      console.log('✅ [LOGIN] Authentication successful! Redirecting to beta waitlist...');
      console.log('👤 [LOGIN] User authenticated');
      
      // DEBUG: Log password gate status
      console.log('🔍 [DEBUG] PASSWORD_GATE_ENABLED env var:', process.env.EXPO_PUBLIC_PASSWORD_GATE_ENABLED);
      console.log('🔍 [DEBUG] Should show password gate?', process.env.EXPO_PUBLIC_PASSWORD_GATE_ENABLED === 'true');
      
      router.replace('/beta-waitlist');
    } else {
      console.log('🔐 [LOGIN] User not authenticated, showing login screen');
    }
  }, [isAuthenticated]);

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
          <ConnectEmbed
            client={client}
            theme={colorScheme || 'dark'}
            wallets={wallets}
            showThirdwebBranding={false}
          />
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={[styles.footerText, { color: text }]}>
            Secure • Private • Encrypted
          </Text>
        </View>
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
  footer: {
    alignItems: 'center',
    marginTop: 24,
  },
  footerText: {
    fontSize: 14,
    opacity: 0.6,
  },
});

