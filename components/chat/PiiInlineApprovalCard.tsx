import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { entityLabels, type PiiEntity, type PiiSettings } from '@/constants/pii';
import { chatModels } from '@/constants/models';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { PiiPreviewResponse, PromptRequestBase } from '@/lib/pii/types';
import { hydrateContentWithPii } from '@/utils/piiSegments';
import { CheckIcon, ChevronDownIcon, SettingsIcon } from '@/components/icons';
import { hapticLight } from '@/utils/haptics';

interface PiiInlineApprovalCardProps {
  preview: PiiPreviewResponse | null;
  draftReq: PromptRequestBase | null;
  piiSettings: PiiSettings;
  isPreviewing: boolean;
  isApproving: boolean;
  isSending: boolean;
  errorMessage?: string | null;
  onCancel: () => void;
  onPersistSettings: (nextSettings: PiiSettings) => void;
  onRepreview: (nextSettings: PiiSettings, nextContent?: string) => void;
  onApproveAndSend: (payload: {
    redactedPrompt: string;
    hydratedPrompt: string;
    piiParameters?: Record<string, string>;
  }) => void;
  onOpenSettings?: () => void;
}

const PLACEHOLDER_PATTERN = /<([A-Z_]+)_\d+>/g;

const extractPreviewText = (
  preview: PiiPreviewResponse | null,
  draftReq: PromptRequestBase | null
) => {
  const contentForModel =
    preview?.preview?.contentForModel ?? (preview as any)?.contentForModel ?? null;

  if (typeof contentForModel === 'string') {
    return contentForModel;
  }

  if (contentForModel && typeof contentForModel === 'object' && !Array.isArray(contentForModel)) {
    const directText = (contentForModel as any)?.text ?? (contentForModel as any)?.content;
    if (typeof directText === 'string') {
      return directText;
    }
  }

  if (Array.isArray(contentForModel)) {
    const textPart = contentForModel.find(
      (part: any) => part?.type === 'input_text' || part?.type === 'text'
    );
    const textValue = textPart?.text ?? textPart?.content;
    if (typeof textValue === 'string') {
      return textValue;
    }
  }

  return draftReq?.message?.content ?? '';
};

const extractPreviewParameters = (preview: PiiPreviewResponse | null) => {
  const params = preview?.piiParameters ?? (preview?.preview as any)?.piiParameters ?? {};
  if (!params || typeof params !== 'object') {
    return {};
  }
  return params as Record<string, string>;
};

const extractDetectedEntities = (
  promptText: string,
  piiParameters: Record<string, string>
) => {
  const entitySet = new Set<PiiEntity>();
  const register = (raw: string) => {
    if (raw in entityLabels) {
      entitySet.add(raw as PiiEntity);
    }
  };

  let match: RegExpExecArray | null;
  const pattern = new RegExp(PLACEHOLDER_PATTERN);
  while ((match = pattern.exec(promptText)) !== null) {
    register(match[1]);
  }
  Object.keys(piiParameters).forEach((key) => {
    const entityMatch = key.match(/<([A-Z_]+)_\d+>/);
    if (entityMatch) {
      register(entityMatch[1]);
    }
  });

  return Array.from(entitySet);
};

export function PiiInlineApprovalCard({
  preview,
  draftReq,
  piiSettings,
  isPreviewing,
  isApproving,
  isSending,
  errorMessage,
  onCancel,
  onPersistSettings,
  onRepreview,
  onApproveAndSend,
  onOpenSettings,
}: PiiInlineApprovalCardProps) {
  const background = useThemeColor({}, 'surfaceBrand');
  const surfaceBrandMuted = useThemeColor({}, 'surfaceBrandMuted');
  const brandBlueStrong = useThemeColor({}, 'brandBlueStrong');
  const brandBlueMuted = useThemeColor({}, 'brandBlueMuted');
  const text = useThemeColor({}, 'text');
  const textSecondary = useThemeColor({}, 'textSecondary');
  const textTertiary = useThemeColor({}, 'textTertiary');
  const surfaceElevated = useThemeColor({}, 'surfaceElevated');
  const border = useThemeColor({}, 'border');
  const destructive = useThemeColor({}, 'destructive');

  const previewPiiParameters = useMemo(() => extractPreviewParameters(preview), [preview]);
  const previewPrompt = useMemo(
    () => extractPreviewText(preview, draftReq),
    [draftReq, preview]
  );
  const detectedEntities = useMemo(
    () => extractDetectedEntities(previewPrompt, previewPiiParameters),
    [previewPiiParameters, previewPrompt]
  );

  const [editablePrompt, setEditablePrompt] = useState(previewPrompt);
  const [localSettings, setLocalSettings] = useState<PiiSettings>(piiSettings);
  const [baselinePrompt, setBaselinePrompt] = useState(previewPrompt);
  const previewSignature =
    `${preview?.draftDigest ?? preview?.draftId ?? 'draft'}|${previewPrompt}|${JSON.stringify(previewPiiParameters)}`;

  useEffect(() => {
    setEditablePrompt(previewPrompt);
    setBaselinePrompt(previewPrompt);
    setLocalSettings(piiSettings);
  }, [piiSettings, previewSignature, previewPrompt]);

  const currentModelLabel = useMemo(() => {
    const modelId = draftReq?.modelId;
    return chatModels.find((model) => model.id === modelId)?.name ?? 'GPT-5.2';
  }, [draftReq?.modelId]);

  const isDirty =
    editablePrompt !== baselinePrompt ||
    localSettings.skipAll !== piiSettings.skipAll ||
    localSettings.requireApproval !== piiSettings.requireApproval ||
    localSettings.entities.join('|') !== piiSettings.entities.join('|');

  const primaryLabel = isDirty
    ? isPreviewing
      ? 'Updating...'
      : 'Update Preview'
    : isApproving || isSending
    ? 'Sending...'
    : 'Resend';

  const noRedactableData =
    detectedEntities.length === 0 && Object.keys(previewPiiParameters).length === 0;

  const handleToggleEntity = (entity: PiiEntity) => {
    hapticLight();
    setLocalSettings((prev) => {
      const exists = prev.entities.includes(entity);
      return {
        ...prev,
        skipAll: false,
        entities: exists
          ? prev.entities.filter((item) => item !== entity)
          : [...prev.entities, entity],
      };
    });
  };

  const handlePrimary = () => {
    const hydratedPrompt = hydrateContentWithPii(editablePrompt, previewPiiParameters).text;
    if (isDirty) {
      onPersistSettings(localSettings);
      onRepreview(localSettings, hydratedPrompt);
      return;
    }

    onPersistSettings(localSettings);
    onApproveAndSend({
      redactedPrompt: editablePrompt,
      hydratedPrompt,
      piiParameters: previewPiiParameters,
    });
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: background,
          borderColor: border,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <Text style={[styles.headerLabel, { color: textSecondary }]}>PROMPT</Text>
        <View style={styles.headerActions}>
          <Text style={[styles.modelLabel, { color: text }]}>{currentModelLabel}</Text>
          <ChevronDownIcon size={14} color={text} />
        </View>
      </View>

      <View style={[styles.promptBox, { backgroundColor: surfaceBrandMuted }]}>
        <TextInput
          multiline
          value={editablePrompt}
          onChangeText={setEditablePrompt}
          style={[styles.promptInput, { color: text }]}
          selectionColor={brandBlueStrong}
          placeholder="Previewing prompt..."
          placeholderTextColor={textTertiary}
        />
      </View>

      <View style={styles.headerRow}>
        <Text style={[styles.headerLabel, { color: textSecondary }]}>PII REDACTION</Text>
        <View style={styles.toggleRow}>
          {onOpenSettings ? (
            <TouchableOpacity
              onPress={() => {
                hapticLight();
                onOpenSettings();
              }}
              style={[styles.settingsButton, { backgroundColor: surfaceElevated }]}
            >
              <SettingsIcon size={15} color={text} />
            </TouchableOpacity>
          ) : null}
          <Switch
            value={!localSettings.skipAll}
            onValueChange={(value) => {
              hapticLight();
              setLocalSettings((prev) => ({
                ...prev,
                skipAll: !value,
              }));
            }}
            thumbColor="#FFFFFF"
            trackColor={{ false: '#BFC2C8', true: brandBlueStrong }}
          />
        </View>
      </View>

      <View style={styles.entityWrap}>
        {noRedactableData ? (
          <Text style={[styles.emptyText, { color: textTertiary }]}>No Redactable Data</Text>
        ) : (
          detectedEntities.map((entity) => {
            const active = localSettings.entities.includes(entity) && !localSettings.skipAll;
            return (
              <TouchableOpacity
                key={entity}
                onPress={() => handleToggleEntity(entity)}
                style={[
                  styles.entityChip,
                  {
                    backgroundColor: active ? brandBlueStrong : 'rgba(255,255,255,0.68)',
                    borderColor: active ? brandBlueMuted : brandBlueMuted,
                    opacity: localSettings.skipAll ? 0.48 : 1,
                  },
                ]}
                disabled={localSettings.skipAll}
              >
                <View
                  style={[
                    styles.entityIndicator,
                    {
                      backgroundColor: active ? 'rgba(255,255,255,0.24)' : 'transparent',
                      borderColor: active ? 'rgba(255,255,255,0.36)' : brandBlueMuted,
                    },
                  ]}
                >
                  {active ? <CheckIcon size={10} color="#FFFFFF" /> : null}
                </View>
                <Text
                  style={[
                    styles.entityChipText,
                    { color: active ? '#FFFFFF' : brandBlueStrong },
                  ]}
                >
                  {entityLabels[entity]}
                </Text>
              </TouchableOpacity>
            );
          })
        )}
      </View>

      {errorMessage ? (
        <Text style={[styles.errorText, { color: destructive }]}>{errorMessage}</Text>
      ) : null}

      <View style={styles.buttonRow}>
        <TouchableOpacity
          onPress={onCancel}
          style={[styles.secondaryButton, { backgroundColor: 'rgba(255,255,255,0.72)' }]}
          disabled={isPreviewing || isApproving || isSending}
        >
          <Text style={[styles.secondaryButtonText, { color: text }]}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handlePrimary}
          style={[styles.primaryButton, { backgroundColor: brandBlueStrong }]}
          disabled={isPreviewing || isApproving || isSending}
        >
          {isPreviewing || isApproving || isSending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : null}
          <Text style={styles.primaryButtonText}>{primaryLabel}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 24,
    padding: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLabel: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modelLabel: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  promptBox: {
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 88,
  },
  promptInput: {
    minHeight: 68,
    fontSize: 15,
    lineHeight: 24,
    padding: 0,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  settingsButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entityWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  emptyText: {
    fontSize: 14,
    lineHeight: 20,
  },
  entityChip: {
    minHeight: 30,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  entityIndicator: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entityChipText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.4,
  },
  primaryButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
});
