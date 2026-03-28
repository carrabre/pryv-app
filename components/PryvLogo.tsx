import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';

interface PryvLogoProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
  glow?: boolean;
  radius?: number;
}

const pryvLogoMark = require('../assets/images/pryv-logo-mark.png');

export function PryvLogo({
  size = 84,
  style,
  glow = false,
  radius,
}: PryvLogoProps) {
  const resolvedRadius = radius ?? Math.min(32, Math.max(16, Math.round(size * 0.32)));

  return (
    <View
      style={[
        styles.outer,
        glow && {
          shadowColor: '#6DD8FF',
          shadowOpacity: 0.28,
          shadowRadius: size * 0.2,
          shadowOffset: { width: 0, height: size * 0.05 },
          elevation: 8,
        },
        { width: size, height: size },
        style,
      ]}
    >
      <View style={[styles.inner, { borderRadius: resolvedRadius }]}>
        <Image
          source={pryvLogoMark}
          resizeMode="contain"
          style={[styles.image, { borderRadius: resolvedRadius }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  inner: {
    width: '100%',
    height: '100%',
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
