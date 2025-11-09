/**
 * Loading Screen Component
 * Full-screen loading animation
 * Note: This component doesn't use theme colors since it may be rendered before ThemeProvider
 */

import React from 'react';
import { View, StyleSheet, useColorScheme } from 'react-native';
import { LottieLoading } from '@/components/LottieLoading';

export function LoadingScreen() {
  const colorScheme = useColorScheme();
  const backgroundColor = colorScheme === 'dark' ? '#000000' : '#FFFFFF';

  return (
    <View style={[styles.container, { backgroundColor }]}>
      <LottieLoading size={80} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});

