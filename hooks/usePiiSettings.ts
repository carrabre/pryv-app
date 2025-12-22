/**
 * PII Settings Hook
 * Persists user redaction preferences and exposes handy toggles
 */

import { useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_PII_SETTINGS,
  PII_SETTINGS_STORAGE_KEY,
  type PiiSettings,
  type PiiEntity,
} from '@/constants/pii';

const getDefaultSettings = (): PiiSettings => ({
  skipAll: DEFAULT_PII_SETTINGS.skipAll,
  entities: [...DEFAULT_PII_SETTINGS.entities],
  requireApproval: DEFAULT_PII_SETTINGS.requireApproval,
});

const getStorageKey = (userId?: string) =>
  userId ? `${PII_SETTINGS_STORAGE_KEY}:${userId}` : PII_SETTINGS_STORAGE_KEY;

export interface UsePiiSettingsReturn {
  settings: PiiSettings;
  isLoading: boolean;
  toggleSkipAll: () => void;
  toggleEntity: (entity: PiiEntity) => void;
  toggleRequireApproval: () => void;
  resetToDefaults: () => void;
  setSettings: (next: PiiSettings) => void;
}

export function usePiiSettings(userId?: string): UsePiiSettingsReturn {
  const [settings, setSettingsState] = useState<PiiSettings>(getDefaultSettings());
  const [isLoading, setIsLoading] = useState(true);
  const storageKey = getStorageKey(userId);

  const applySettings = useCallback((next: PiiSettings) => {
    setSettingsState({
      skipAll: next.skipAll,
      entities: [...next.entities],
      requireApproval: !!next.requireApproval,
    });
  }, []);

  const persistSettings = useCallback(async (next: PiiSettings) => {
    applySettings(next);
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(next));
    } catch (error) {
      console.error('Failed to save PII settings:', error);
    }
  }, [applySettings, storageKey]);

  const loadSettings = useCallback(async () => {
    setIsLoading(true);
    try {
      let stored = await AsyncStorage.getItem(storageKey);
      if (!stored && userId) {
        stored = await AsyncStorage.getItem(PII_SETTINGS_STORAGE_KEY);
        if (stored) {
          await AsyncStorage.setItem(storageKey, stored);
        }
      }
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<PiiSettings>;
        if (parsed && Array.isArray(parsed.entities)) {
          applySettings({
            skipAll: !!parsed.skipAll,
            entities: parsed.entities as PiiEntity[],
            requireApproval:
              typeof parsed.requireApproval === 'boolean'
                ? parsed.requireApproval
                : DEFAULT_PII_SETTINGS.requireApproval,
          });
          return;
        }
      }
      applySettings(getDefaultSettings());
    } catch (error) {
      console.error('Failed to load PII settings:', error);
      applySettings(getDefaultSettings());
    } finally {
      setIsLoading(false);
    }
  }, [applySettings, storageKey, userId]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const toggleSkipAll = useCallback(() => {
    const next: PiiSettings = {
      skipAll: !settings.skipAll,
      entities: settings.skipAll ? [...DEFAULT_PII_SETTINGS.entities] : [],
      requireApproval: settings.requireApproval,
    };
    persistSettings(next);
  }, [settings, persistSettings]);

  const toggleEntity = useCallback((entity: PiiEntity) => {
    if (settings.skipAll) return;
    const exists = settings.entities.includes(entity);
    const nextEntities = exists
      ? settings.entities.filter((e) => e !== entity)
      : [...settings.entities, entity];
    const next: PiiSettings = {
      ...settings,
      entities: nextEntities,
    };
    persistSettings(next);
  }, [settings, persistSettings]);

  const toggleRequireApproval = useCallback(() => {
    persistSettings({
      ...settings,
      requireApproval: !settings.requireApproval,
    });
  }, [settings, persistSettings]);

  const resetToDefaults = useCallback(() => {
    persistSettings(getDefaultSettings());
  }, [persistSettings]);

  return {
    settings,
    isLoading,
    toggleSkipAll,
    toggleEntity,
    toggleRequireApproval,
    resetToDefaults,
    setSettings: persistSettings,
  };
}
