import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { useThemeColor } from '@/hooks/useThemeColor';
import { ChevronDownIcon, CheckIcon, XIcon } from '@/components/icons';
import {
  DEFAULT_GPT_5_4_REASONING_EFFORT,
  getSupportedReasoningEfforts,
  isGptReasoningModelId,
  type Gpt54ReasoningEffort,
} from '@/lib/ai/reasoning';
import { resolveModelId } from '@/constants/models';
import { hapticLight } from '@/utils/haptics';

const EFFORT_LABELS: Record<Gpt54ReasoningEffort, string> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'X-High',
  max: 'Max',
};

const EFFORT_DESCRIPTIONS: Record<Gpt54ReasoningEffort, string> = {
  none: 'Leaves the effort to the provider.',
  minimal: 'Fastest responses with the least extra thinking.',
  low: 'Adds a small amount of extra reasoning.',
  medium: 'Balanced default for harder prompts.',
  high: 'More deliberate thinking for difficult work.',
  xhigh: 'Extended reasoning effort with higher latency.',
  max: 'Maximum reasoning effort with the highest depth.',
};

export interface Gpt54ThinkingSelectorProps {
  selectedModel: string;
  selectedEffort: Gpt54ReasoningEffort;
  onSelectEffort: (effort: Gpt54ReasoningEffort) => void;
  disabled?: boolean;
}

export function Gpt54ThinkingSelector({
  selectedModel,
  selectedEffort,
  onSelectEffort,
  disabled = false,
}: Gpt54ThinkingSelectorProps) {
  const [visible, setVisible] = useState(false);
  const popover = useThemeColor({}, 'popover');
  const border = useThemeColor({}, 'borderStrong');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const sheetScrim = useThemeColor({}, 'sheetScrim');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const selectedIconColor = useThemeColor(
    { light: brandBlue, dark: '#FFFFFF' },
    'iconStrong'
  );

  const isVisibleForModel = isGptReasoningModelId(resolveModelId(selectedModel));

  const supportedEfforts = useMemo(
    () => getSupportedReasoningEfforts(resolveModelId(selectedModel)),
    [selectedModel]
  );

  const items = useMemo(
    () =>
      supportedEfforts.map((effort) => ({
        value: effort,
        label: EFFORT_LABELS[effort],
        description: EFFORT_DESCRIPTIONS[effort],
      })),
    [supportedEfforts]
  );

  const selectedItem = items.find((item) => item.value === selectedEffort);

  if (!isVisibleForModel) {
    return null;
  }

  return (
    <>
      <TouchableOpacity
        testID="gpt54-thinking-selector"
        onPress={() => {
          if (disabled) {
            return;
          }
          hapticLight();
          setVisible(true);
        }}
        disabled={disabled}
        style={[styles.trigger, disabled && styles.triggerDisabled]}
        activeOpacity={0.8}
      >
        <Text style={styles.triggerLabel}>Thinking</Text>
        <Text style={styles.triggerText} numberOfLines={1}>
          {selectedItem?.label || EFFORT_LABELS[DEFAULT_GPT_5_4_REASONING_EFFORT]}
        </Text>
        <ChevronDownIcon size={14} color="#FFFFFF" />
      </TouchableOpacity>

      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={() => setVisible(false)}
      >
        <Pressable
          style={[styles.overlay, { backgroundColor: sheetScrim }]}
          onPress={() => {
            hapticLight();
            setVisible(false);
          }}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[styles.menu, { backgroundColor: popover, borderColor: border }]}
          >
            <View style={[styles.header, { borderBottomColor: border }]}>
              <Text style={[styles.headerTitle, { color: text }]}>Thinking effort</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close thinking selector"
                onPress={() => {
                  hapticLight();
                  setVisible(false);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.closeButton}
              >
                <XIcon size={16} color={subtext} />
              </TouchableOpacity>
            </View>
            <ScrollView bounces={false} showsVerticalScrollIndicator>
              {items.map((item) => {
                const isSelected = item.value === selectedEffort;
                return (
                  <TouchableOpacity
                    key={item.value}
                    testID={`gpt54-thinking-selector-item-${item.value}`}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    onPress={() => {
                      hapticLight();
                      onSelectEffort(item.value);
                      setVisible(false);
                    }}
                    style={styles.menuItem}
                    activeOpacity={0.75}
                  >
                    <View style={styles.menuCopy}>
                      <Text style={[styles.menuLabel, { color: text }]}>{item.label}</Text>
                      <Text style={[styles.menuDescription, { color: subtext }]}>
                        {item.description}
                      </Text>
                    </View>
                    {isSelected ? <CheckIcon size={16} color={selectedIconColor} /> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    minHeight: 28,
    maxWidth: 132,
    paddingLeft: 6,
    paddingRight: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  triggerDisabled: {
    opacity: 0.55,
  },
  triggerLabel: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  triggerText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 16,
    paddingBottom: 160,
  },
  menu: {
    maxHeight: '65%',
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  closeButton: {
    padding: 4,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuCopy: {
    flex: 1,
    gap: 2,
  },
  menuLabel: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  menuDescription: {
    fontSize: 12,
    lineHeight: 16,
  },
});
