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

  return (
    <View style={styles.container}>
      <Text style={[styles.greeting, { color: text }]}>
        How can I assist
      </Text>
      <Text style={[styles.greeting, { color: text }]}>
        {'you '}
        <Text style={{ color: brandBlue }}>— privately?</Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 48,
  },
  greeting: {
    fontSize: 40,
    fontWeight: '600',
    letterSpacing: -1.4,
    lineHeight: 42,
    textAlign: 'center',
  },
});

