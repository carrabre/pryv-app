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
import { client } from '@/lib/thirdweb';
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
          <View style={[styles.callout, { borderColor: brandBlue }]}>
            <Text style={[styles.calloutText, { color: text }]}>
              Private interaction with state-of-the-art models lets you harness cutting-edge intelligence for sensitive tasks while keeping your data confidential, removing 24 pieces of PII from text, images, and PDFs.
            </Text>
          </View>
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
  callout: {
    marginTop: 16,
    padding: 12,
    borderRadius: 12,
    borderWidth: 2,
  },
  calloutText: {
    textAlign: 'center',
    fontSize: 14,
    lineHeight: 20,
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
});
