/**
 * Dropdown Component
 * Native modal-based dropdown menu
 */

import React, { useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  TouchableOpacity,
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableWithoutFeedback,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { ChevronDownIcon, CheckIcon, InfoIcon } from '../icons';
import { hapticLight } from '@/utils/haptics';

export interface DropdownItem {
  label: string;
  value: string;
  description?: string;
  disabled?: boolean;
  disabledReason?: string;
}

export interface DropdownProps {
  items: DropdownItem[];
  selectedValue: string;
  onSelect: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

export function Dropdown({
  items,
  selectedValue,
  onSelect,
  placeholder = 'Select...',
  disabled = false,
}: DropdownProps) {
  const [visible, setVisible] = useState(false);
  const [hoveredValue, setHoveredValue] = useState<string | null>(null);

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const border = useThemeColor({}, 'border');
  const popover = useThemeColor({}, 'popover');
  const popoverForeground = useThemeColor({}, 'popoverForeground');
  const accent = useThemeColor({}, 'accent');
  const accentForeground = useThemeColor({}, 'accentForeground');
  const mutedForeground = useThemeColor({}, 'mutedForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');

  const selectedItem = items.find((item) => item.value === selectedValue);

  const handleSelect = (value: string) => {
    hapticLight();
    onSelect(value);
    setVisible(false);
  };

  const isWeb = Platform.OS === 'web';

  return (
    <>
      <TouchableOpacity
        onPress={() => {
          if (disabled) return;
          hapticLight();
          setVisible(true);
        }}
        disabled={disabled}
        style={[
          styles.trigger,
          {
            backgroundColor: background,
            borderColor: border,
            opacity: disabled ? 0.5 : 1,
          },
        ]}
      >
        <Text
          style={[styles.triggerText, { color: text }]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {selectedItem?.label || placeholder}
        </Text>
        <ChevronDownIcon size={16} color={mutedForeground} />
      </TouchableOpacity>

      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={() => setVisible(false)}
      >
        <TouchableWithoutFeedback
          onPress={() => {
            hapticLight();
            setVisible(false);
          }}
        >
          <View style={styles.overlay}>
            <TouchableWithoutFeedback>
              <View
                style={[
                  styles.dropdown,
                  {
                    backgroundColor: popover,
                    borderColor: border,
                  },
                ]}
              >
                <ScrollView style={styles.scrollView}>
                  {items.map((item) => {
                    const isSelected = item.value === selectedValue;
                    const isItemDisabled = item.disabled;
                    const showDisabledReasonIcon =
                      !!isItemDisabled && !!item.disabledReason;
                    const isTooltipVisible =
                      isWeb && hoveredValue === item.value && showDisabledReasonIcon;
                    return (
                      <TouchableOpacity
                        key={item.value}
                        onPress={() =>
                          !isItemDisabled ? handleSelect(item.value) : undefined
                        }
                        accessibilityState={{ disabled: !!isItemDisabled, selected: isSelected }}
                        style={[
                          styles.item,
                          isSelected && {
                            backgroundColor: accent,
                          },
                          isItemDisabled && styles.disabledItem,
                        ]}
                        activeOpacity={isItemDisabled ? 1 : 0.6}
                      >
                        <View style={styles.itemContent}>
                          <Text
                            style={[
                              styles.itemLabel,
                              {
                                color: isItemDisabled
                                  ? mutedForeground
                                  : isSelected
                                    ? accentForeground
                                    : popoverForeground,
                              },
                            ]}
                          >
                            {item.label}
                          </Text>
                          {item.description && (
                            <Text
                              style={[
                                styles.itemDescription,
                                { color: mutedForeground },
                              ]}
                            >
                              {item.description}
                            </Text>
                          )}
                        </View>
                        <View style={styles.rightSide}>
                          {showDisabledReasonIcon && (
                            <View style={styles.infoWrap}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Why is this model disabled?"
                                onPress={() => {
                                  hapticLight();
                                  if (!item.disabledReason) return;
                                  if (!isWeb) {
                                    Alert.alert('Model unavailable', item.disabledReason);
                                  }
                                }}
                                onHoverIn={() => {
                                  if (isWeb) setHoveredValue(item.value);
                                }}
                                onHoverOut={() => {
                                  if (isWeb) setHoveredValue(null);
                                }}
                                style={styles.infoButton}
                              >
                                <InfoIcon size={16} color={mutedForeground} />
                              </Pressable>
                              {isTooltipVisible && (
                                <View
                                  style={[
                                    styles.tooltip,
                                    {
                                      backgroundColor: popoverForeground,
                                      borderColor: border,
                                    },
                                  ]}
                                >
                                  <Text style={[styles.tooltipText, { color: popover }]}>
                                    {item.disabledReason}
                                  </Text>
                                </View>
                              )}
                            </View>
                          )}
                          {isSelected && <CheckIcon size={16} color={brandBlue} />}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 8,
    gap: 8,
    maxWidth: 180,
    flexShrink: 1,
  },
  triggerText: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 1,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  dropdown: {
    width: '100%',
    maxWidth: 400,
    maxHeight: 400,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 8,
  },
  scrollView: {
    maxHeight: 400,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    gap: 8,
  },
  disabledItem: {
    opacity: 0.5,
  },
  itemContent: {
    flex: 1,
  },
  itemLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  itemDescription: {
    fontSize: 12,
    marginTop: 4,
  },
  rightSide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  infoWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoButton: {
    padding: 4,
    borderRadius: 999,
  },
  tooltip: {
    position: 'absolute',
    right: 22,
    top: -8,
    maxWidth: 220,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 6,
    zIndex: 10,
  },
  tooltipText: {
    fontSize: 12,
    lineHeight: 16,
  },
});
