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
});

export interface UsePiiSettingsReturn {
  settings: PiiSettings;
  isLoading: boolean;
  toggleSkipAll: () => void;
  toggleEntity: (entity: PiiEntity) => void;
  resetToDefaults: () => void;
  setSettings: (next: PiiSettings) => void;
}

export function usePiiSettings(): UsePiiSettingsReturn {
  const [settings, setSettingsState] = useState<PiiSettings>(getDefaultSettings());
  const [isLoading, setIsLoading] = useState(true);

  const applySettings = useCallback((next: PiiSettings) => {
    setSettingsState({
      skipAll: next.skipAll,
      entities: [...next.entities],
    });
  }, []);

  const persistSettings = useCallback(async (next: PiiSettings) => {
    applySettings(next);
    try {
      await AsyncStorage.setItem(PII_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      console.error('Failed to save PII settings:', error);
    }
  }, [applySettings]);

  const loadSettings = useCallback(async () => {
    setIsLoading(true);
    try {
      const stored = await AsyncStorage.getItem(PII_SETTINGS_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<PiiSettings>;
        if (parsed && Array.isArray(parsed.entities)) {
          applySettings({
            skipAll: !!parsed.skipAll,
            entities: parsed.entities as PiiEntity[],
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
  }, [applySettings]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const toggleSkipAll = useCallback(() => {
    const next: PiiSettings = {
      skipAll: !settings.skipAll,
      entities: settings.skipAll ? [...DEFAULT_PII_SETTINGS.entities] : [],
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

  const resetToDefaults = useCallback(() => {
    persistSettings(getDefaultSettings());
  }, [persistSettings]);

  return {
    settings,
    isLoading,
    toggleSkipAll,
    toggleEntity,
    resetToDefaults,
    setSettings: persistSettings,
  };
}
