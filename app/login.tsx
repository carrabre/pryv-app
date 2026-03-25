/**
 * Login Screen
 * Wallet connection and authentication
 */

import React, { useCallback } from 'react';
import { View, StyleSheet, StatusBar } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { LoadingScreen } from '@/components/LoadingScreen';
import { AuthSheet } from '@/components/AuthSheet';
import { hapticLight } from '@/utils/haptics';

export default function LoginScreen() {
  const { colorScheme } = useTheme();
  const { hasResolvedAuth, isAuthenticated } = useAccount();
  const background = useThemeColor({}, 'background');

  useFocusEffect(
    useCallback(() => {
      hapticLight();
    }, [])
  );

  // Show branded loading animation while we finish auth and route to beta gate/chat
  if (hasResolvedAuth && isAuthenticated) {
    return <LoadingScreen />;
  }

  return (
    <View style={[styles.container, { backgroundColor: background }]}>
      <StatusBar
        barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'}
      />
      <AuthSheet showScrim={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
