/**
 * Avatar Component
 * User and assistant avatar circles
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { BotIcon, UserIcon } from '../icons';

export type AvatarType = 'user' | 'assistant';

export interface AvatarProps {
  type: AvatarType;
  size?: number;
  style?: ViewStyle;
}

export function Avatar({ type, size = 32, style }: AvatarProps) {
  const primary = useThemeColor({}, 'primary');
  const primaryForeground = useThemeColor({}, 'primaryForeground');
  const muted = useThemeColor({}, 'muted');

  const isUser = type === 'user';

  return (
    <View
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: isUser ? primary : muted,
        },
        style,
      ]}
    >
      {isUser ? (
        <UserIcon size={size * 0.6} color={primaryForeground} />
      ) : (
        <BotIcon size={size * 0.6} color={primary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});

