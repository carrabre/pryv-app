/**
 * Lottie Loading Animation Component
 * Displays the custom loading animation from loading.json
 */

import React, { useEffect, useRef } from 'react';
import { View, StyleSheet, ViewStyle, ActivityIndicator } from 'react-native';
import LottieView from 'lottie-react-native';

export interface LottieLoadingProps {
  size?: number;
  style?: ViewStyle;
}

export function LottieLoading({ size = 40, style }: LottieLoadingProps) {
  const animationRef = useRef<LottieView>(null);

  useEffect(() => {
    console.log(`✨ [LOTTIE] LottieLoading rendered with size: ${size}`);
    
    // Start animation when component mounts
    if (animationRef.current) {
      animationRef.current.play();
      console.log('▶️ [LOTTIE] Animation play() called');
    }
  }, [size]);

  return (
    <View style={[styles.container, { width: size, height: size }, style]}>
      <LottieView
        ref={animationRef}
        source={require('@/assets/images/loading.json')}
        autoPlay={true}
        loop={true}
        style={styles.lottie}
        resizeMode="contain"
        onAnimationFailure={(error) => {
          console.error('❌ [LOTTIE] Animation failed to load:', error);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  lottie: {
    width: '100%',
    height: '100%',
  },
});

