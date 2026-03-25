import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

import { useThemeColor } from '@/hooks/useThemeColor';
import { PryvLogo } from '@/components/PryvLogo';

interface PryvBrandBallProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
  glow?: boolean;
}

export function PryvBrandBall({
  size = 84,
  style,
  glow = true,
}: PryvBrandBallProps) {
  const brandGradientStart = useThemeColor({}, 'brandGradientStart');
  const brandGradientMid = useThemeColor({}, 'brandGradientMid');
  const brandGradientEnd = useThemeColor({}, 'brandGradientEnd');
  const brandBlueMuted = useThemeColor({}, 'brandBlueMuted');

  return (
    <View
      style={[
        styles.wrapper,
        glow && {
          shadowColor: brandGradientMid,
          shadowOpacity: 0.45,
          shadowRadius: size * 0.26,
          shadowOffset: { width: 0, height: size * 0.06 },
          elevation: 12,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.ring,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: brandBlueMuted,
          },
        ]}
      />
      <LinearGradient
        colors={[brandGradientStart, brandGradientMid, brandGradientEnd]}
        locations={[0, 0.55, 1]}
        start={{ x: 0.05, y: 0.1 }}
        end={{ x: 1, y: 0.9 }}
        style={[
          styles.ball,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
          },
        ]}
      >
        <View
          style={[
            styles.logoWrap,
            {
              width: size * 0.48,
              height: size * 0.48,
              borderRadius: size * 0.24,
            },
          ]}
        >
          <PryvLogo size={size * 0.42} />
        </View>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.26,
    transform: [{ scale: 1.14 }],
  },
  ball: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.88)',
    overflow: 'hidden',
  },
});
