import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import { chatModels, type ModelId } from '@/constants/models';
import { CheckIcon, ChevronDownIcon, SearchIcon, XIcon } from '@/components/icons';
import { hapticLight } from '@/utils/haptics';

export interface ModelSelectorProps {
  selectedModel: ModelId;
  onSelectModel: (modelId: ModelId) => void;
  disabled?: boolean;
  disabledModels?: ModelId[];
}

const PROVIDER_ORDER = ['openai', 'anthropic', 'google', 'xai'] as const;
const PROVIDER_LABELS: Record<(typeof PROVIDER_ORDER)[number], string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  xai: 'xAI',
};

export function ModelSelector({
  selectedModel,
  onSelectModel,
  disabled = false,
  disabledModels,
}: ModelSelectorProps) {
  const [visible, setVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const popover = useThemeColor({}, 'popover');
  const border = useThemeColor({}, 'borderStrong');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const sheetScrim = useThemeColor({}, 'sheetScrim');
  const surfaceElevated = useThemeColor({}, 'surfaceElevated');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const selectedIconColor = useThemeColor(
    { light: brandBlue, dark: '#FFFFFF' },
    'iconStrong'
  );

  const items = useMemo(() => {
    const providerRank = new Map<string, number>(PROVIDER_ORDER.map((p, idx) => [p, idx]));
    return chatModels
      .map((model, idx) => ({
        label: model.name,
        value: model.id,
        description: model.description,
        provider: model.provider,
        disabled: disabledModels?.includes(model.id),
        disabledReason:
          disabledModels?.includes(model.id) && !model.supportsWebSearch
            ? 'Disabled because it doesn’t currently support search.'
            : undefined,
        idx,
      }))
      .sort((a, b) => {
        const aRank = providerRank.get(a.provider) ?? PROVIDER_ORDER.length;
        const bRank = providerRank.get(b.provider) ?? PROVIDER_ORDER.length;
        if (aRank !== bRank) return aRank - bRank;
        return a.idx - b.idx;
      });
  }, [disabledModels]);

  const groupedItems = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    const filtered = normalizedQuery
      ? items.filter(
          (item) =>
            item.label.toLowerCase().includes(normalizedQuery) ||
            item.value.toLowerCase().includes(normalizedQuery) ||
            (item.description ?? '').toLowerCase().includes(normalizedQuery) ||
            PROVIDER_LABELS[item.provider].toLowerCase().includes(normalizedQuery)
        )
      : items;

    return PROVIDER_ORDER.map((provider) => ({
      provider,
      label: PROVIDER_LABELS[provider],
      items: filtered.filter((item) => item.provider === provider),
    })).filter((group) => group.items.length > 0);
  }, [items, searchQuery]);

  const selectedItem = items.find((item) => item.value === selectedModel);

  const closeMenu = () => {
    setVisible(false);
    setSearchQuery('');
  };

  return (
    <>
      <TouchableOpacity
        testID="model-selector"
        accessibilityRole="button"
        accessibilityLabel={`Model: ${selectedItem?.label || 'Select model'}`}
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
        onRequestClose={closeMenu}
      >
        <Pressable
          style={[styles.overlay, { backgroundColor: sheetScrim }]}
          onPress={() => {
            hapticLight();
            closeMenu();
          }}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[styles.menu, { backgroundColor: popover, borderColor: border }]}
          >
            <View style={[styles.header, { borderBottomColor: border }]}>
              <Text style={[styles.headerTitle, { color: text }]}>Select model</Text>
              <TouchableOpacity
                testID="model-selector-close"
                accessibilityRole="button"
                accessibilityLabel="Close model selector"
                onPress={() => {
                  hapticLight();
                  closeMenu();
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.closeButton}
              >
                <XIcon size={16} color={subtext} />
              </TouchableOpacity>
            </View>

            <View style={[styles.searchContainer, { backgroundColor: surfaceElevated, borderColor: border }]}>
              <SearchIcon size={14} color={subtext} />
              <TextInput
                testID="model-selector-search"
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={`Filter ${chatModels.length} models...`}
                placeholderTextColor={subtext}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.searchInput, { color: text }]}
              />
              {searchQuery.length > 0 ? (
                <TouchableOpacity
                  testID="model-selector-search-clear"
                  accessibilityRole="button"
                  accessibilityLabel="Clear model filter"
                  onPress={() => setSearchQuery('')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <XIcon size={14} color={subtext} />
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView
              style={styles.scrollArea}
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator
            >
              {groupedItems.length === 0 ? (
                <View style={styles.emptyState}>
                  <Text style={[styles.emptyText, { color: subtext }]}>
                    No models match &ldquo;{searchQuery.trim()}&rdquo;.
                  </Text>
                </View>
              ) : (
                groupedItems.map((group) => (
                  <View key={group.provider}>
                    <View style={styles.groupHeader}>
                      <Text style={[styles.groupTitle, { color: subtext }]}>
                        {group.label}
                      </Text>
                    </View>
                    {group.items.map((item) => {
                      const isSelected = item.value === selectedModel;
                      return (
                        <TouchableOpacity
                          key={item.value}
                          testID={`model-selector-item-${item.value}`}
                          accessibilityRole="button"
                          accessibilityLabel={item.label}
                          onPress={() => {
                            if (item.disabled) {
                              return;
                            }
                            hapticLight();
                            onSelectModel(item.value as ModelId);
                            closeMenu();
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
                  </View>
                ))
              )}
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
    paddingBottom: 120,
  },
  menu: {
    maxHeight: '76%',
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
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginTop: 10,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  scrollArea: {
    flexGrow: 0,
  },
  groupHeader: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 2,
  },
  groupTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  emptyState: {
    paddingHorizontal: 16,
    paddingVertical: 24,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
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
