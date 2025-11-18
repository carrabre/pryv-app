/**
 * Bottom sheet style modal for configuring PII redaction
 */

import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Pressable,
} from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';
import {
  entityCategories,
  entityLabels,
  type PiiEntity,
  type PiiSettings,
} from '@/constants/pii';
import { CheckIcon, XIcon } from '@/components/icons';

interface PiiSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  settings: PiiSettings;
  toggleSkipAll: () => void;
  toggleEntity: (entity: PiiEntity) => void;
}

export function PiiSettingsModal({
  visible,
  onClose,
  settings,
  toggleSkipAll,
  toggleEntity,
}: PiiSettingsModalProps) {
  const background = useThemeColor({}, 'background');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const muted = useThemeColor({}, 'mutedForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');

  const renderCategory = (title: string, entities: PiiEntity[]) => {
    const enabledCount = entities.filter((entity) => settings.entities.includes(entity)).length;

    return (
      <View key={title} style={{ marginBottom: 24 }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: muted, marginBottom: 12, textTransform: 'uppercase' }}>
          {title} ({enabledCount}/{entities.length})
        </Text>
        {entities.map((entity) => {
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
              onPress={() => toggleEntity(entity)}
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

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.5)',
          justifyContent: 'flex-end',
        }}
        onPress={onClose}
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
            <TouchableOpacity onPress={onClose} accessibilityLabel="Close PII settings">
              <XIcon size={20} color={muted} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ padding: 20 }}>
            <TouchableOpacity
              onPress={toggleSkipAll}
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
