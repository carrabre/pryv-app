import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { PiiSegment } from '@/hooks/useChat';
import { useThemeColor } from '@/hooks/useThemeColor';

interface PiiRedactionSummaryProps {
  segments?: PiiSegment[];
  counts?: { entityType: string; label: string; count: number }[];
  variant?: 'assistant' | 'user';
}

export function PiiRedactionSummary({
  segments,
  counts,
  variant = 'assistant',
}: PiiRedactionSummaryProps) {
  const hasCounts = Boolean(counts && counts.length > 0);
  const hasSegments = Boolean(segments && segments.length > 0);

  if (!hasCounts && !hasSegments) {
    return null;
  }

  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const chipBg = useThemeColor(
    variant === 'user'
      ? { light: 'rgba(59,130,246,0.16)', dark: 'rgba(96,165,250,0.18)' }
      : { light: 'rgba(59,130,246,0.1)', dark: 'rgba(96,165,250,0.2)' },
    'hover'
  );
  const chipText = useThemeColor(
    variant === 'user' ? { light: brandBlue, dark: brandBlue } : { light: '#0F172A', dark: '#E2E8F0' },
    'text'
  );
  const subtleText = useThemeColor({}, 'textSecondary');

  const derivedCounts = hasCounts
    ? counts!
    : Object.entries(
        (segments || []).reduce<Record<string, { label: string; count: number }>>((acc, segment) => {
          const key = segment.entityType;
          acc[key] = acc[key]
            ? { label: acc[key].label, count: acc[key].count + 1 }
            : { label: segment.label, count: 1 };
          return acc;
        }, {})
      ).map(([entityType, data]) => ({
        entityType,
        label: data.label,
        count: data.count,
      }));

  const chips = [...derivedCounts].sort((a, b) => a.label.localeCompare(b.label));

  return (
    <View style={[styles.container, { borderColor: border }]}>
      <Text style={[styles.title, { color: subtleText }]}>PII redacted</Text>
      <View style={styles.chips}>
        {chips.map((chip) => (
          <View
            key={chip.entityType}
            style={[
              styles.chip,
              {
                backgroundColor: chipBg,
                borderColor: variant === 'user' ? 'rgba(59,130,246,0.35)' : 'transparent',
              },
            ]}
          >
            <Text style={[styles.chipText, { color: chipText }]}>
              {chip.label}
              {chip.count > 1 ? ` (${chip.count})` : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 8,
    gap: 8,
  },
  title: {
    fontSize: 12,
    fontWeight: '500',
    textTransform: 'uppercase',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});


