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

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const border = useThemeColor({}, 'border');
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
    height: 44,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
  },
});

