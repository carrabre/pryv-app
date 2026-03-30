/**
 * Compact button that shows overall PII redaction status
 */

import React from 'react';
import { TouchableOpacity, Text, StyleSheet, View } from 'react-native';
import { ShieldIcon } from '@/components/icons';
import { useThemeColor } from '@/hooks/useThemeColor';
import { hapticLight } from '@/utils/haptics';

interface PiiToggleButtonProps {
  onPress: () => void;
  isEnabled: boolean;
  enabledCount: number;
  disabled?: boolean;
  isLoading?: boolean;
}

export function PiiToggleButton({
  onPress,
  isEnabled,
  enabledCount,
  disabled = false,
  isLoading = false,
}: PiiToggleButtonProps) {
  const glassStrong = useThemeColor({}, 'glassStrong');
  const border = useThemeColor({}, 'glassBorder');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const mutedForeground = useThemeColor({}, 'mutedForeground');
  const iconColor = useThemeColor(
    { light: isEnabled ? '#FFFFFF' : mutedForeground, dark: '#FFFFFF' },
    'iconStrong'
  );

  const buttonBackground = isEnabled ? brandBlue : glassStrong;

  const handlePress = () => {
    if (disabled || isLoading) return;
    hapticLight();
    onPress();
  };

  return (
    <TouchableOpacity
      onPress={handlePress}
      disabled={disabled || isLoading}
      style={[
        styles.button,
        {
          backgroundColor: buttonBackground,
          borderColor: border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
      accessibilityLabel={
        isEnabled
          ? `PII redaction enabled for ${enabledCount} types`
          : 'PII redaction disabled'
      }
      accessibilityRole="button"
    >
      <ShieldIcon size={18} color={iconColor} />
      {isEnabled && enabledCount > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{enabledCount}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 40,
    height: 40,
    borderRadius: 12.5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#000000',
  },
});
