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
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { LottieLoading } from '@/components/LottieLoading';
import { hapticLight, hapticMedium, hapticHeavy } from '@/utils/haptics';

export type ButtonVariant = 'default' | 'outline' | 'ghost' | 'secondary' | 'destructive';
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
  const primary = useThemeColor({}, 'primary');
  const primaryForeground = useThemeColor({}, 'primaryForeground');
  const secondary = useThemeColor({}, 'secondary');
  const secondaryForeground = useThemeColor({}, 'secondaryForeground');
  const destructive = useThemeColor({}, 'destructive');
  const destructiveForeground = useThemeColor({}, 'destructiveForeground');
  const border = useThemeColor({}, 'border');

  // Variant styles
  const getVariantStyle = (): ViewStyle => {
    switch (variant) {
      case 'outline':
        return {
          backgroundColor: background,
          borderWidth: 1,
          borderColor: border,
        };
      case 'ghost':
        return {
          backgroundColor: 'transparent',
        };
      case 'secondary':
        return {
          backgroundColor: secondary,
        };
      case 'destructive':
        return {
          backgroundColor: destructive,
        };
      default:
        return {
          backgroundColor: primary,
        };
    }
  };

  const getTextColor = (): string => {
    switch (variant) {
      case 'outline':
      case 'ghost':
        return primary;
      case 'secondary':
        return secondaryForeground;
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
        return { height: 36, paddingHorizontal: 12 };
      case 'lg':
        return { height: 44, paddingHorizontal: 32 };
      case 'icon':
        return { width: 40, height: 40, paddingHorizontal: 0 };
      default:
        return { height: 40, paddingHorizontal: 16 };
    }
  };

  const getTextSize = (): TextStyle => {
    switch (size) {
      case 'sm':
        return { fontSize: 13 };
      case 'lg':
        return { fontSize: 16 };
      default:
        return { fontSize: 14 };
    }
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
      activeOpacity={0.7}
      style={[
        styles.base,
        getVariantStyle(),
        getSizeStyle(),
        (disabled || loading) && styles.disabled,
        style,
      ]}
    >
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
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  text: {
    fontWeight: '500',
  },
  disabled: {
    opacity: 0.5,
  },
});

