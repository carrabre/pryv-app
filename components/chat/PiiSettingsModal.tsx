/**
 * Bottom sheet style modal for configuring PII redaction
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  Keyboard,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Pressable,
  TextInput,
  useWindowDimensions,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import {
  entityCategories,
  entityLabels,
  type PiiEntity,
  type PiiSettings,
} from '@/constants/pii';
import { CheckIcon, SearchIcon, XIcon } from '@/components/icons';
import { hapticLight } from '@/utils/haptics';

interface PiiSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  settings: PiiSettings;
  toggleSkipAll: () => void;
  toggleEntity: (entity: PiiEntity) => void;
  toggleRequireApproval: () => void;
}

export function PiiSettingsModal({
  visible,
  onClose,
  settings,
  toggleSkipAll,
  toggleEntity,
  toggleRequireApproval,
}: PiiSettingsModalProps) {
  const background = useThemeColor({ light: '#111111', dark: '#111111' }, 'sheetBackground');
  const border = useThemeColor({ light: '#2C2C30', dark: '#2C2C30' }, 'border');
  const text = useThemeColor({ light: '#FFFFFF', dark: '#FFFFFF' }, 'text');
  const muted = useThemeColor({ light: '#959595', dark: '#959595' }, 'mutedForeground');
  const inputBackground = useThemeColor({ light: '#2A2A2A', dark: '#2A2A2A' }, 'inputBackground');
  const cardBackground = useThemeColor({ light: '#2A2A2A', dark: '#2A2A2A' }, 'surfaceSecondary');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const searchIconColor = useThemeColor({ light: muted, dark: '#FFFFFF' }, 'iconStrong');
  const { height: windowHeight } = useWindowDimensions();

  const [searchQuery, setSearchQuery] = useState('');
  const trimmedQuery = searchQuery.trim();
  const isSearching = trimmedQuery.length > 0;
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent as any, (event: any) => {
      const height = event?.endCoordinates?.height;
      setKeyboardHeight(typeof height === 'number' ? height : 0);
    });
    const hideSub = Keyboard.addListener(hideEvent as any, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      setSearchQuery('');
    }
  }, [visible]);

  useEffect(() => {
    if (settings.skipAll) {
      setSearchQuery('');
    }
  }, [settings.skipAll]);

  const matchesQuery = useMemo(() => {
    if (!isSearching) {
      return (_entity: PiiEntity) => true;
    }
    const needle = trimmedQuery.toLowerCase();
    return (entity: PiiEntity) => entityLabels[entity].toLowerCase().includes(needle);
  }, [isSearching, trimmedQuery]);

  const renderCategory = (title: string, entities: PiiEntity[]) => {
    const visibleEntities = entities.filter(matchesQuery);
    if (visibleEntities.length === 0) {
      return null;
    }

    return (
      <View key={title} style={{ marginBottom: 24 }}>
        <Text
          style={{
            fontSize: 16,
            fontWeight: '700',
            color: text,
            marginBottom: 12,
            letterSpacing: -0.4,
          }}
        >
          {title}
        </Text>
        {visibleEntities.map((entity) => {
          const active = settings.entities.includes(entity);
          return (
            <TouchableOpacity
              key={entity}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                minHeight: 42,
                paddingHorizontal: 16,
                opacity: settings.skipAll ? 0.5 : 1,
              }}
              onPress={() => {
                hapticLight();
                toggleEntity(entity);
              }}
              disabled={settings.skipAll}
            >
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 7.2,
                  backgroundColor: active ? brandBlue : '#6A6A6A',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginRight: 12,
                }}
              >
                {active && <CheckIcon size={14} color="#FFFFFF" />}
              </View>
              <Text style={{ color: text, fontSize: 14, fontWeight: '500' }}>
                {entityLabels[entity]}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  const hasAnyMatches = useMemo(() => {
    if (!isSearching) return true;
    const categories = Object.values(entityCategories) as PiiEntity[][];
    return categories.some((entities) => entities.some(matchesQuery));
  }, [isSearching, matchesQuery]);

  const keyboardInset = Platform.OS === 'ios' ? keyboardHeight : 0;
  const sheetTopGutter = 24;
  const sheetMaxHeight = Platform.OS === 'ios'
    ? Math.max(
        280,
        Math.min(windowHeight * 0.8, windowHeight - keyboardInset - sheetTopGutter)
      )
    : ('80%' as const);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.58)',
          justifyContent: 'flex-end',
          paddingBottom: keyboardInset,
        }}
        onPress={() => {
          hapticLight();
          onClose();
        }}
      >
        <Pressable
          style={{
            backgroundColor: background,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            paddingBottom: 18,
            borderWidth: 1,
            borderColor: border,
            maxHeight: sheetMaxHeight,
          }}
          onPress={(event) => event.stopPropagation()}
        >
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingHorizontal: 14,
              paddingTop: 14,
              paddingBottom: 12,
            }}
          >
            <Text style={{ fontSize: 16, fontWeight: '700', color: text, letterSpacing: -0.4 }}>
              PII Redaction Settings
            </Text>
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                onClose();
              }}
              accessibilityLabel="Close PII settings"
            >
              <XIcon size={22} color={text} />
            </TouchableOpacity>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24 }}
          >
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                toggleSkipAll();
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                minHeight: 64,
                paddingHorizontal: 16,
                backgroundColor: cardBackground,
                borderRadius: 20,
                marginBottom: 6,
              }}
            >
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 7.2,
                  backgroundColor: !settings.skipAll ? brandBlue : '#6A6A6A',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginRight: 12,
                }}
              >
                {!settings.skipAll && <CheckIcon size={15} color="#FFFFFF" />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: text, letterSpacing: -0.4 }}>
                  Enable PII Redaction
                </Text>
                <Text style={{ fontSize: 12, color: muted, lineHeight: 15 }}>
                  Protects personal data before it reaches our AI models.
                </Text>
              </View>
            </TouchableOpacity>

            {!settings.skipAll ? (
              <>
                <TouchableOpacity
                  onPress={() => {
                    hapticLight();
                    toggleRequireApproval();
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    minHeight: 64,
                    paddingHorizontal: 16,
                    backgroundColor: cardBackground,
                    borderRadius: 20,
                    marginBottom: 6,
                  }}
                >
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 7.2,
                      backgroundColor: settings.requireApproval ? brandBlue : '#6A6A6A',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginRight: 12,
                    }}
                  >
                    {settings.requireApproval ? <CheckIcon size={14} color="#FFFFFF" /> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: '700', color: text, letterSpacing: -0.4 }}>
                      Require approval before sending
                    </Text>
                    <Text style={{ fontSize: 12, color: muted, lineHeight: 15 }}>
                      Preview and confirm redaction before it is sent.
                    </Text>
                  </View>
                </TouchableOpacity>

                <View
                  style={{
                    backgroundColor: inputBackground,
                    borderColor: border,
                    borderWidth: 1,
                    borderRadius: 20,
                    marginBottom: 16,
                  }}
                >
                  {isSearching && !hasAnyMatches ? (
                    <Text style={{ color: muted, fontSize: 13, paddingHorizontal: 16, paddingTop: 12 }}>
                      No entities match “{trimmedQuery}”.
                    </Text>
                  ) : null}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingHorizontal: 16,
                      paddingVertical: 12,
                    }}
                  >
                    <SearchIcon size={20} color={searchIconColor} />
                    <TextInput
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      placeholder="Search chats"
                      placeholderTextColor={muted}
                      style={{ color: text, fontSize: 14, marginLeft: 10, flex: 1 }}
                      autoCapitalize="none"
                      autoCorrect={false}
                      clearButtonMode="while-editing"
                      returnKeyType="search"
                      autoFocus={visible && !settings.skipAll}
                    />
                  </View>
                </View>
              </>
            ) : null}

            {!settings.skipAll && (
              <>
                {renderCategory('Financial', entityCategories.financial)}
                {renderCategory('Personal IDs', entityCategories.personal)}
                {renderCategory('Medical & Gov', entityCategories.medical)}
                {renderCategory('Location & Time', entityCategories.locationTime)}
                {renderCategory('Other', entityCategories.other)}
              </>
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
