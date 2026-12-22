import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  type StyleProp,
  View,
  type ViewStyle,
} from 'react-native';

export interface LottieLoadingProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
}

export function LottieLoading({ size = 40, style }: LottieLoadingProps) {
  return (
    <View style={[styles.container, { width: size, height: size }, style]}>
      <ActivityIndicator
        accessibilityLabel="Loading"
        color="#278BC0"
        size={size >= 40 ? 'large' : 'small'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
