/**
 * Textarea Component
 * Auto-resizing multiline input
 */

import React, { useState } from 'react';
import {
  TextInput,
  TextInputProps,
  StyleSheet,
  View,
  ViewStyle,
  NativeSyntheticEvent,
  TextInputContentSizeChangeEventData,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';

export interface TextareaProps extends TextInputProps {
  containerStyle?: ViewStyle;
  minHeight?: number;
  maxHeight?: number;
}

export function Textarea({
  style,
  containerStyle,
  minHeight = 112,
  maxHeight = 400,
  ...props
}: TextareaProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [height, setHeight] = useState(minHeight);

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const border = useThemeColor({}, 'border');
  const ring = useThemeColor({}, 'ring');
  const mutedForeground = useThemeColor({}, 'mutedForeground');

  const handleContentSizeChange = (
    e: NativeSyntheticEvent<TextInputContentSizeChangeEventData>
  ) => {
    const newHeight = Math.max(
      minHeight,
      Math.min(maxHeight, e.nativeEvent.contentSize.height + 16)
    );
    setHeight(newHeight);
  };

  return (
    <View style={containerStyle}>
      <TextInput
        multiline
        textAlignVertical="top"
        style={[
          styles.textarea,
          {
            backgroundColor: background,
            color: text,
            borderColor: isFocused ? ring : border,
            height,
            minHeight,
            maxHeight,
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
        onContentSizeChange={handleContentSizeChange}
        {...props}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  textarea: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 16,
  },
});

