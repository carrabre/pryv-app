/**
 * Button Component
 * Replicates the web app's button variants and styling
 */

import React from 'react';
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  ViewStyle,
  TextStyle,
  StyleProp,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useThemeColor } from '@/hooks/useThemeColor';
import { LottieLoading } from '@/components/LottieLoading';
import { hapticLight, hapticMedium, hapticHeavy } from '@/utils/haptics';
import { BRAND_GRADIENT_LOCATIONS, buildBrandGradientColors } from '@/utils/gradients';

export type ButtonVariant =
  | 'default'
  | 'outline'
  | 'ghost'
  | 'secondary'
  | 'destructive'
  | 'glass'
  | 'soft';
export type ButtonSize = 'default' | 'sm' | 'lg' | 'icon';
export type ButtonHaptic = 'light' | 'medium' | 'heavy' | 'none';

export interface ButtonProps {
  title?: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  /**
   * Haptic feedback to fire on press.
   * Defaults to light for app-wide button tap feel.
   */
  haptic?: ButtonHaptic;
}

export function Button({
  title,
  onPress,
  variant = 'default',
  size = 'default',
  disabled = false,
  loading = false,
  children,
  style,
  textStyle,
  haptic = 'light',
}: ButtonProps) {
  const background = useThemeColor({}, 'background');
  const primaryForeground = useThemeColor({}, 'primaryForeground');
  const secondary = useThemeColor({}, 'secondary');
  const secondaryForeground = useThemeColor({}, 'secondaryForeground');
  const destructive = useThemeColor({}, 'destructive');
  const destructiveForeground = useThemeColor({}, 'destructiveForeground');
  const borderStrong = useThemeColor({}, 'borderStrong');
  const accent = useThemeColor({}, 'accent');
  const accentForeground = useThemeColor({}, 'accentForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const brandGradientStart = useThemeColor({}, 'brandGradientStart');
  const brandGradientMid = useThemeColor({}, 'brandGradientMid');
  const brandGradientEnd = useThemeColor({}, 'brandGradientEnd');
  const brandGradientColors = buildBrandGradientColors(
    brandGradientStart,
    brandGradientMid,
    brandGradientEnd
  );
  const glass = useThemeColor({}, 'glass');
  const glassBorder = useThemeColor({}, 'glassBorder');

  const getVariantStyle = (): ViewStyle => {
    switch (variant) {
      case 'outline':
        return {
          backgroundColor: background,
          borderWidth: 1,
          borderColor: borderStrong,
        };
      case 'ghost':
        return {
          backgroundColor: 'transparent',
        };
      case 'secondary':
        return {
          backgroundColor: secondary,
        };
      case 'glass':
        return {
          backgroundColor: glass,
          borderWidth: 1,
          borderColor: glassBorder,
        };
      case 'soft':
        return {
          backgroundColor: accent,
        };
      case 'destructive':
        return {
          backgroundColor: destructive,
        };
      default:
        return {
          backgroundColor: brandBlue,
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.14)',
        };
    }
  };

  const getTextColor = (): string => {
    switch (variant) {
      case 'outline':
      case 'ghost':
        return brandBlue;
      case 'secondary':
        return secondaryForeground;
      case 'glass':
        return primaryForeground;
      case 'soft':
        return accentForeground;
      case 'destructive':
        return destructiveForeground;
      default:
        return primaryForeground;
    }
  };

  // Size styles
  const getSizeStyle = (): ViewStyle => {
    switch (size) {
      case 'sm':
        return { minHeight: 34, paddingHorizontal: 14 };
      case 'lg':
        return { minHeight: 64, paddingHorizontal: 28 };
      case 'icon':
        return { width: 40, height: 40, paddingHorizontal: 0 };
      default:
        return { minHeight: 52, paddingHorizontal: 18 };
    }
  };

  const getTextSize = (): TextStyle => {
    switch (size) {
      case 'sm':
        return { fontSize: 13, lineHeight: 16 };
      case 'lg':
        return { fontSize: 16, lineHeight: 20 };
      default:
        return { fontSize: 14, lineHeight: 18 };
    }
  };

  const renderBackground = () => {
    if (variant === 'default' && !(disabled || loading)) {
      return (
        <LinearGradient
          colors={brandGradientColors}
          locations={BRAND_GRADIENT_LOCATIONS}
          start={{ x: 0, y: 0.4 }}
          end={{ x: 1, y: 0.6 }}
          style={styles.absoluteFill}
        />
      );
    }

    return <View pointerEvents="none" style={[styles.absoluteFill, getVariantStyle()]} />;
  };

  const handlePress = () => {
    if (disabled || loading) return;
    switch (haptic) {
      case 'none':
        break;
      case 'medium':
        hapticMedium();
        break;
      case 'heavy':
        hapticHeavy();
        break;
      case 'light':
      default:
        hapticLight();
        break;
    }
    onPress?.();
  };

  return (
    <TouchableOpacity
      onPress={handlePress}
      disabled={disabled || loading}
      activeOpacity={0.82}
      style={[
        styles.base,
        getSizeStyle(),
        getVariantStyle(),
        (disabled || loading) && styles.disabled,
        variant === 'default' && !(disabled || loading) && styles.defaultShadow,
        variant === 'destructive' && styles.destructiveShadow,
        style,
      ]}
    >
      {renderBackground()}
      {loading ? (
        <LottieLoading size={size === 'sm' ? 24 : size === 'lg' ? 32 : 28} />
      ) : (
        <>
          {children || (
            <Text
              style={[
                styles.text,
                { color: getTextColor() },
                getTextSize(),
                textStyle,
              ]}
            >
              {title}
            </Text>
          )}
        </>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    overflow: 'hidden',
  },
  text: {
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  disabled: {
    opacity: 0.5,
  },
  absoluteFill: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 22,
  },
  defaultShadow: {
    shadowColor: '#57BCFF',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 18,
    elevation: 6,
  },
  destructiveShadow: {
    shadowColor: '#CC2424',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 4,
  },
});
