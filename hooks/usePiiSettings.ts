/**
 * PII Settings Hook
 * Persists user redaction preferences and exposes handy toggles
 */

import { useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_PII_ENTITIES,
  DEFAULT_PII_SETTINGS,
  PII_ENTITIES_ADDED_IN_V2,
  PII_SETTINGS_STORAGE_KEY,
  type PiiSettings,
  type PiiEntity,
} from '@/constants/pii';

const getDefaultSettings = (): PiiSettings => ({
  skipAll: DEFAULT_PII_SETTINGS.skipAll,
  entities: [...DEFAULT_PII_SETTINGS.entities],
});

const STORED_VERSION = 2;
type StoredPiiSettings = Partial<PiiSettings> & { requireApproval?: boolean; version?: number };

export const sanitizeStoredPiiSettings = (next?: StoredPiiSettings): PiiSettings => {
  if (!next || !Array.isArray(next.entities)) {
    return getDefaultSettings();
  }

  // The enclave refuses a request that names a type it does not know. A type that is newer than the
  // saved settings is hidden: the user never chose to send it.
  const known = next.entities.filter((entity) => DEFAULT_PII_ENTITIES.includes(entity));
  const added = next.version === STORED_VERSION || next.skipAll ? [] : PII_ENTITIES_ADDED_IN_V2;
  return {
    skipAll: !!next.skipAll,
    entities: [...new Set<PiiEntity>([...known, ...added])],
  };
};

const getStorageKey = (userId?: string) =>
  userId ? `${PII_SETTINGS_STORAGE_KEY}:${userId}` : PII_SETTINGS_STORAGE_KEY;

export interface UsePiiSettingsReturn {
  settings: PiiSettings;
  isLoading: boolean;
  toggleSkipAll: () => void;
  toggleEntity: (entity: PiiEntity) => void;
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
    });
  }, []);

  const persistSettings = useCallback(async (next: PiiSettings) => {
    applySettings(next);
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify({ ...next, version: STORED_VERSION }));
    } catch (error) {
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
        const parsed = JSON.parse(stored) as StoredPiiSettings;
        if (parsed && Array.isArray(parsed.entities)) {
          const sanitized = sanitizeStoredPiiSettings(parsed);
          applySettings(sanitized);
          if (parsed.version !== STORED_VERSION) {
            await AsyncStorage.setItem(storageKey, JSON.stringify({ ...sanitized, version: STORED_VERSION }));
          }
          return;
        }
      }
      applySettings(getDefaultSettings());
    } catch (error) {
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
