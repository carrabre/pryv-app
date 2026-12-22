import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';

interface PryvLogoProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
  glow?: boolean;
  radius?: number;
}

export function PryvLogo({
  size = 84,
  style,
  glow = false,
  radius,
}: PryvLogoProps) {
  const resolvedRadius = radius ?? Math.min(32, Math.max(16, Math.round(size * 0.32)));

  return (
    <View
      accessibilityLabel="Application icon"
      style={[
        styles.outer,
        glow && {
          shadowColor: '#278BC0',
          shadowOpacity: 0.2,
          shadowRadius: size * 0.18,
          shadowOffset: { width: 0, height: size * 0.04 },
          elevation: 6,
        },
        {
          borderRadius: resolvedRadius,
          height: size,
          width: size,
        },
        style,
      ]}
    >
      <MaterialCommunityIcons
        color="#FFFFFF"
        name="shield-lock-outline"
        size={Math.round(size * 0.62)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    alignItems: 'center',
    backgroundColor: '#278BC0',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
