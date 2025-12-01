import React, { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';

export interface PiiHighlightProps {
  value: string;
  label: string;
  entityType: string;
  placeholder?: string;
}

const HINT_TIMEOUT_MS = 2000;

export function PiiHighlight({ value, label, entityType }: PiiHighlightProps) {
  const [hintVisible, setHintVisible] = useState(false);
  const [hintTimer, setHintTimer] = useState<ReturnType<typeof setTimeout> | null>(null);

  const highlightBg = useThemeColor({ light: 'rgba(59,130,246,0.12)', dark: 'rgba(96,165,250,0.25)' }, 'hover');
  const highlightText = useThemeColor({ light: '#0F172A', dark: '#E2E8F0' }, 'text');
  const hintTextColor = useThemeColor({ light: '#0F172A', dark: '#F1F5F9' }, 'textSecondary');

  useEffect(() => {
    return () => {
      if (hintTimer) {
        clearTimeout(hintTimer);
      }
    };
  }, [hintTimer]);

  const showHint = useCallback(() => {
    setHintVisible(true);
    if (hintTimer) {
      clearTimeout(hintTimer);
    }
    setHintTimer(
      setTimeout(() => {
        setHintVisible(false);
        setHintTimer(null);
      }, HINT_TIMEOUT_MS)
    );
  }, [hintTimer]);

  const hideHint = () => {
    if (hintTimer) {
      clearTimeout(hintTimer);
      setHintTimer(null);
    }
    setHintVisible(false);
  };

  const sharedProps = {
    onMouseEnter: Platform.OS === 'web' ? () => setHintVisible(true) : undefined,
    onMouseLeave: Platform.OS === 'web' ? () => setHintVisible(false) : undefined,
    onLongPress: Platform.OS !== 'web' ? showHint : undefined,
    onPressOut: Platform.OS !== 'web' ? hideHint : undefined,
  };

  return (
    <Text
      accessibilityLabel={`Redacted ${label}`}
      accessibilityHint={`This ${label} value was protected during redaction`}
      style={[
        styles.highlight,
        {
          backgroundColor: highlightBg,
          color: highlightText,
        },
      ]}
      {...sharedProps}
    >
      {value}
      {hintVisible && (
        <Text style={[styles.hint, { color: hintTextColor }]}>{`  • ${label} redacted (${entityType.replace(/_/g, ' ')})`}</Text>
      )}
    </Text>
  );
}

const styles = StyleSheet.create({
  highlight: {
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    fontWeight: '600',
    overflow: 'hidden',
  },
  hint: {
    fontSize: 12,
    fontWeight: '400',
  },
});


