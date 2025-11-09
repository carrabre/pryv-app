/**
 * Thinking Message Component
 * Loading animation while AI is processing
 */

import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { LottieLoading } from '@/components/LottieLoading';

export function ThinkingMessage() {
  useEffect(() => {
    console.log('🎬 [THINKING] ThinkingMessage component MOUNTED - Lottie animation should be visible!');
    return () => {
      console.log('🛑 [THINKING] ThinkingMessage component UNMOUNTED');
    };
  }, []);

  return (
    <View style={styles.container}>
      <View style={styles.messageWrapper}>
        <View style={styles.animationContainer}>
          <LottieLoading size={48} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messageWrapper: {
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'center',
  },
  animationContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
});
