/**
 * Input Component
 * Themed text input with focus states
 */

import React, { useState } from 'react';
import {
  TextInput,
  TextInputProps,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';

export interface InputProps extends TextInputProps {
  containerStyle?: ViewStyle;
}

export function Input({ style, containerStyle, ...props }: InputProps) {
  const [isFocused, setIsFocused] = useState(false);

  const background = useThemeColor({}, 'surfaceSecondary');
  const text = useThemeColor({}, 'text');
  const border = useThemeColor({}, 'borderStrong');
  const ring = useThemeColor({}, 'ring');
  const mutedForeground = useThemeColor({}, 'mutedForeground');

  return (
    <View style={containerStyle}>
      <TextInput
        style={[
          styles.input,
          {
            backgroundColor: background,
            color: text,
            borderColor: isFocused ? ring : border,
          },
          style,
        ]}
        placeholderTextColor={mutedForeground}
        onFocus={(e) => {
          setIsFocused(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setIsFocused(false);
          props.onBlur?.(e);
        }}
        {...props}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 16,
    fontSize: 16,
    lineHeight: 20,
  },
});

