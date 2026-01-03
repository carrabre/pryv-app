/**
 * Bottom sheet style modal for configuring PII redaction
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Pressable,
  TextInput,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import {
  entityCategories,
  entityLabels,
  type PiiEntity,
  type PiiSettings,
} from '@/constants/pii';
import { CheckIcon, XIcon } from '@/components/icons';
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
  const background = useThemeColor({}, 'background');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const muted = useThemeColor({}, 'mutedForeground');
  const inputBackground = useThemeColor({}, 'inputBackground');
  const brandBlue = useThemeColor({}, 'brandBlue');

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
    const enabledCount = visibleEntities.filter((entity) => settings.entities.includes(entity)).length;

    return (
      <View key={title} style={{ marginBottom: 24 }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: muted, marginBottom: 12, textTransform: 'uppercase' }}>
          {title} ({enabledCount}/{visibleEntities.length})
        </Text>
        {visibleEntities.map((entity) => {
          const active = settings.entities.includes(entity);
          return (
            <TouchableOpacity
              key={entity}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 10,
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
                  borderRadius: 6,
                  borderWidth: 1.5,
                  borderColor: active ? brandBlue : border,
                  backgroundColor: active ? brandBlue : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginRight: 12,
                }}
              >
                {active && <CheckIcon size={14} color="#FFFFFF" />}
              </View>
              <Text style={{ color: text, fontSize: 15 }}>{entityLabels[entity]}</Text>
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

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.5)',
          justifyContent: 'flex-end',
        }}
        onPress={() => {
          hapticLight();
          onClose();
        }}
      >
        <Pressable
          style={{
            backgroundColor: background,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingBottom: 16,
            borderWidth: 1,
            borderColor: border,
            maxHeight: '80%',
          }}
          onPress={(event) => event.stopPropagation()}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flexGrow: 1 }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingHorizontal: 20,
                paddingTop: 16,
                paddingBottom: 12,
                borderBottomWidth: 1,
                borderBottomColor: border,
              }}
            >
              <Text style={{ fontSize: 18, fontWeight: '600', color: text }}>
                PII Redaction Settings
              </Text>
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  onClose();
                }}
                accessibilityLabel="Close PII settings"
              >
                <XIcon size={20} color={muted} />
              </TouchableOpacity>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              stickyHeaderIndices={settings.skipAll ? [] : [1]}
              contentContainerStyle={{ padding: 20, paddingBottom: 28 + keyboardHeight }}
              scrollIndicatorInsets={{ bottom: keyboardHeight }}
            >
              <TouchableOpacity
                onPress={() => {
                  hapticLight();
                  toggleSkipAll();
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 12,
                  marginBottom: 20,
                  borderBottomWidth: 1,
                  borderBottomColor: border,
                }}
              >
                <View
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 8,
                    borderWidth: 1.5,
                    borderColor: !settings.skipAll ? brandBlue : border,
                    backgroundColor: !settings.skipAll ? brandBlue : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 12,
                  }}
                >
                  {!settings.skipAll && <CheckIcon size={15} color="#FFFFFF" />}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 16, fontWeight: '600', color: text }}>
                    Enable PII Redaction
                  </Text>
                  <Text style={{ fontSize: 13, color: muted }}>
                    Protects personal data before it reaches our AI models.
                  </Text>
                </View>
              </TouchableOpacity>

              {!settings.skipAll ? (
                <View
                  style={{
                    backgroundColor: background,
                    paddingBottom: 12,
                    marginBottom: 16,
                    borderBottomWidth: 1,
                    borderBottomColor: border,
                  }}
                >
                  {isSearching && !hasAnyMatches && (
                    <Text style={{ color: muted, fontSize: 13, marginBottom: 10 }}>
                      No entities match “{trimmedQuery}”.
                    </Text>
                  )}
                  <View
                    style={{
                      backgroundColor: inputBackground,
                      borderColor: border,
                      borderWidth: 1,
                      borderRadius: 12,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                    }}
                  >
                    <TextInput
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      placeholder="Search PII entities…"
                      placeholderTextColor={muted}
                      style={{ color: text, fontSize: 15 }}
                      autoCapitalize="none"
                      autoCorrect={false}
                      clearButtonMode="while-editing"
                      returnKeyType="search"
                      autoFocus={visible && !settings.skipAll}
                    />
                  </View>
                </View>
              ) : null}

              {!settings.skipAll && (
                <>
                  <View
                    style={{
                      marginBottom: 16,
                      paddingBottom: 16,
                      borderBottomWidth: 1,
                      borderBottomColor: border,
                    }}
                  >
                    <TouchableOpacity
                      onPress={() => {
                        hapticLight();
                        toggleRequireApproval();
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 8,
                      }}
                    >
                      <View
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 6,
                          borderWidth: 1.5,
                          borderColor: settings.requireApproval ? brandBlue : border,
                          backgroundColor: settings.requireApproval ? brandBlue : 'transparent',
                          alignItems: 'center',
                          justifyContent: 'center',
                          marginRight: 12,
                        }}
                      >
                        {settings.requireApproval && <CheckIcon size={14} color="#FFFFFF" />}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 15, fontWeight: '600', color: text }}>
                          Require approval before sending
                        </Text>
                        <Text style={{ fontSize: 12, color: muted }}>
                          Preview and confirm redaction before it is sent.
                        </Text>
                      </View>
                    </TouchableOpacity>
                  </View>

                  {renderCategory('Financial', entityCategories.financial)}
                  {renderCategory('Personal IDs', entityCategories.personal)}
                  {renderCategory('Medical & Gov', entityCategories.medical)}
                  {renderCategory('Location & Time', entityCategories.locationTime)}
                  {renderCategory('Other', entityCategories.other)}
                </>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
