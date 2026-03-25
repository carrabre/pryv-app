import React from 'react';
import { View, StyleSheet, Text } from 'react-native';
import { LottieLoading } from '@/components/LottieLoading';
import { useThemeColor } from '@/hooks/useThemeColor';

export function ThinkingMessage() {
  const text = useThemeColor({}, 'text');
  const card = useThemeColor({}, 'surfaceSecondary');
  const border = useThemeColor({}, 'borderStrong');

  return (
    <View style={styles.container}>
      <View style={[styles.messageWrapper, { backgroundColor: card, borderColor: border }]}>
        <LottieLoading size={28} />
        <Text style={[styles.label, { color: text }]}>Thinking...</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  messageWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignSelf: 'flex-start',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
});
