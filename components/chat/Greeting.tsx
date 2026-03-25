/**
 * Greeting Component
 * Welcome message for empty chat state
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';

export function Greeting() {
  const text = useThemeColor({}, 'text');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const textSecondary = useThemeColor({}, 'textSecondary');

  return (
    <View style={styles.container}>
      <Text style={[styles.greeting, { color: text }]}>
        How can I assist
      </Text>
      <Text style={[styles.greeting, { color: text }]}>
        {'you '}
        <Text style={{ color: brandBlue }}>— privately?</Text>
      </Text>
      <Text style={[styles.caption, { color: textSecondary }]}>
        Ask, review, and send with privacy controls built into every step.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingHorizontal: 36,
  },
  greeting: {
    fontSize: 36,
    fontWeight: '500',
    letterSpacing: -1.6,
    lineHeight: 38,
    textAlign: 'center',
  },
  caption: {
    marginTop: 16,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: -0.2,
    textAlign: 'center',
  },
});
