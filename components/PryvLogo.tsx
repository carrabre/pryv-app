import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';

interface PryvLogoProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
  glow?: boolean;
}

const pryvLogoMark = require('../assets/images/pryv-logo-mark.png');

export function PryvLogo({ size = 84, style, glow = false }: PryvLogoProps) {
  return (
    <View
      style={[
        styles.wrapper,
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
      <Image source={pryvLogoMark} resizeMode="contain" style={styles.image} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
