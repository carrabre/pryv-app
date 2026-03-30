import React, { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { chatModels, type ModelId } from '@/constants/models';
import { CheckIcon, ChevronDownIcon } from '@/components/icons';
import { hapticLight } from '@/utils/haptics';

export interface ModelSelectorProps {
  selectedModel: ModelId;
  onSelectModel: (modelId: ModelId) => void;
  disabled?: boolean;
  disabledModels?: ModelId[];
}

export function ModelSelector({
  selectedModel,
  onSelectModel,
  disabled = false,
  disabledModels,
}: ModelSelectorProps) {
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

  const items = useMemo(
    () =>
      chatModels.map((model) => ({
        label: model.name,
        value: model.id,
        description: model.description,
        disabled: disabledModels?.includes(model.id),
        disabledReason:
          disabledModels?.includes(model.id) && !model.supportsWebSearch
            ? "Disabled because it doesn’t currently support search."
            : undefined,
      })),
    [disabledModels]
  );

  const selectedItem = items.find((item) => item.value === selectedModel);

  return (
    <>
      <TouchableOpacity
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
        <Text style={styles.triggerText} numberOfLines={1}>
          {selectedItem?.label || 'Select model'}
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
            {items.map((item) => {
              const isSelected = item.value === selectedModel;
              return (
                <TouchableOpacity
                  key={item.value}
                  onPress={() => {
                    if (item.disabled) {
                      return;
                    }
                    hapticLight();
                    onSelectModel(item.value as ModelId);
                    setVisible(false);
                  }}
                  disabled={item.disabled}
                  style={styles.menuItem}
                  activeOpacity={item.disabled ? 1 : 0.75}
                >
                  <View style={styles.menuCopy}>
                    <Text
                      style={[
                        styles.menuLabel,
                        { color: item.disabled ? subtext : text },
                      ]}
                    >
                      {item.label}
                    </Text>
                    {item.description ? (
                      <Text style={[styles.menuDescription, { color: subtext }]}>
                        {item.description}
                      </Text>
                    ) : null}
                    {item.disabledReason ? (
                      <Text style={[styles.menuMeta, { color: subtext }]}>
                        {item.disabledReason}
                      </Text>
                    ) : null}
                  </View>
                  {isSelected ? <CheckIcon size={16} color={selectedIconColor} /> : null}
                </TouchableOpacity>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    minHeight: 28,
    maxWidth: 160,
    paddingLeft: 6,
    paddingRight: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  triggerDisabled: {
    opacity: 0.55,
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
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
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
  menuMeta: {
    fontSize: 11,
    lineHeight: 15,
  },
});
