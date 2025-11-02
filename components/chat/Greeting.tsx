/**
 * Greeting Component
 * Welcome message for empty chat state
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';

export function Greeting() {
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');

  return (
    <View style={styles.container}>
      <Text style={[styles.greeting, { color: text }]}>
        Hello there!
      </Text>
      <Text style={[styles.subgreeting, { color: subtext }]}>
        How can I help you today?
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    gap: 8,
  },
  greeting: {
    fontSize: 24,
    fontWeight: '600',
  },
  subgreeting: {
    fontSize: 24,
  },
});

