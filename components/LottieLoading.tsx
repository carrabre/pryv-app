/**
 * Lottie Loading Animation Component
 * Displays the custom loading animation from loading.json
 */

import React, { useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  ViewStyle,
  ActivityIndicator,
  Platform,
  UIManager,
} from 'react-native';
import LottieView from 'lottie-react-native';

const hasNativeLottieView =
  Platform.OS === 'web'
    ? true
    : (() => {
        try {
          const fabricManager = (globalThis as any)?.nativeFabricUIManager;
          const fabricHasView =
            typeof fabricManager?.getViewManagerConfig === 'function' &&
            fabricManager.getViewManagerConfig('LottieAnimationView') != null;
          const paperHasView =
            typeof UIManager?.getViewManagerConfig === 'function' &&
            UIManager.getViewManagerConfig('LottieAnimationView') != null;
          return Boolean(fabricHasView || paperHasView);
        } catch {
          return false;
        }
      })();

const shouldUseLottie = hasNativeLottieView;
let hasLoggedFallbackWarning = false;

const warnOnceAboutMissingNativeModule = () => {
  if (Platform.OS === 'web' || hasLoggedFallbackWarning || shouldUseLottie) {
    return;
  }
  hasLoggedFallbackWarning = true;
  console.warn(
    '⚠️ [LOTTIE] Native module unavailable. Showing ActivityIndicator fallback until the dev client is rebuilt with lottie-react-native.'
  );
};

export interface LottieLoadingProps {
  size?: number;
  style?: ViewStyle;
}

export function LottieLoading({ size = 40, style }: LottieLoadingProps) {
  const animationRef = useRef<any>(null);

  useEffect(() => {
    console.log(`✨ [LOTTIE] LottieLoading rendered with size: ${size}`);

    // Start animation when component mounts
    if (shouldUseLottie && animationRef.current) {
      animationRef.current.play();
      console.log('▶️ [LOTTIE] Animation play() called');
    }
  }, [size]);

  if (!shouldUseLottie) {
    warnOnceAboutMissingNativeModule();
    return (
      <View style={[styles.container, { width: size, height: size }, style]}>
        <ActivityIndicator
          color="#76CFF8"
          size={size >= 40 ? 'large' : 'small'}
        />
      </View>
    );
  }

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
