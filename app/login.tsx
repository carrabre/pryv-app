/**
 * Login Screen
 * Wallet connection and authentication
 */

import React, { useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  StatusBar,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { ConnectEmbed } from 'thirdweb/react';
import { client, wallets } from '@/lib/thirdweb';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { PryvLogo } from '@/components/PryvLogo';
import { LoadingScreen } from '@/components/LoadingScreen';
import { hapticLight } from '@/utils/haptics';

export default function LoginScreen() {
  const { colorScheme } = useTheme();
  const { account, hasResolvedAuth, isAuthenticated, isLoading, isWalletAutoConnecting } = useAccount();
  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const brandBlue = useThemeColor({}, 'brandBlue');

  useFocusEffect(
    useCallback(() => {
      hapticLight();
    }, [])
  );

  // Show branded loading animation while we finish auth and route to beta gate/chat
  if (hasResolvedAuth && isAuthenticated) {
    return <LoadingScreen />;
  }

  const showAuthProgress = isLoading || !hasResolvedAuth || isWalletAutoConnecting || Boolean(account);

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

        {/* Sign in */}
        <View style={styles.connectContainer}>
          {showAuthProgress ? (
            <View style={styles.inlineNotice}>
              <Text style={[styles.noticeText, { color: brandBlue }]}>
                Finishing sign-in...
              </Text>
            </View>
          ) : null}
          {!account ? (
            <ConnectEmbed
              autoConnect={false}
              client={client}
              theme={colorScheme || 'dark'}
              wallets={wallets}
              showThirdwebBranding={false}
            />
          ) : null}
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
