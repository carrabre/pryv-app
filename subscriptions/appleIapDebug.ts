import AsyncStorage from '@react-native-async-storage/async-storage';
import { APPLE_IAP_DEBUG_PANEL_ENABLED } from '@/subscriptions/constants';

const APPLE_IAP_DEBUG_STORAGE_KEY = 'pryv.appleIapDebugTrace.v1';
const MAX_APPLE_IAP_DEBUG_EVENTS = 80;

export type AppleIapDebugLevel = 'info' | 'warning' | 'error';

export interface AppleIapDebugEntry {
  id: string;
  sessionId: string;
  step: string;
  level: AppleIapDebugLevel;
  timestamp: string;
  details?: Record<string, unknown>;
}

export interface AppleIapDebugState {
  sessionId: string;
  step: string;
  level: AppleIapDebugLevel;
  entries?: AppleIapDebugEntry[];
}

const SENSITIVE_KEY_PATTERN =
  /(token|signature|signed|jws|wallet|userid|user_id|auth|secret|private|receipt)/i;

const toDebugIdPart = () => Math.random().toString(36).slice(2, 8);

export function createAppleIapDebugSession(prefix = 'iap'): string {
  return `${prefix}-${Date.now().toString(36)}-${toDebugIdPart()}`;
}

const sanitizeDebugValue = (key: string, value: unknown): unknown => {
  if (SENSITIVE_KEY_PATTERN.test(key)) {
    if (
      typeof value === 'boolean' &&
      /^(has|is|can|should)[A-Z_]/.test(key)
    ) {
      return value;
    }
    if (
      typeof value === 'number' &&
      /(count|length|size|parts?)/i.test(key)
    ) {
      return value;
    }
    if (typeof value === 'string') {
      return value ? '<redacted>' : '';
    }
    if (Array.isArray(value)) {
      return `<redacted:${value.length}>`;
    }
    return value == null ? value : '<redacted>';
  }

  if (value == null || typeof value === 'boolean' || typeof value === 'number') {
    return value;
  }

  if (typeof value === 'string') {
    return value.length > 160 ? `${value.slice(0, 160)}...` : value;
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, 10)
      .map((item, index) => sanitizeDebugValue(`${key}.${index}`, item));
  }

  if (typeof value === 'object') {
    return sanitizeAppleIapDebugDetails(value as Record<string, unknown>);
  }

  return String(value);
};

export function sanitizeAppleIapDebugDetails(
  details?: Record<string, unknown> | null
): Record<string, unknown> | undefined {
  if (!details) {
    return undefined;
  }

  return Object.fromEntries(
    Object.entries(details).map(([key, value]) => [
      key,
      sanitizeDebugValue(key, value),
    ])
  );
}

export async function recordAppleIapDebugEvent(
  sessionId: string,
  step: string,
  details?: Record<string, unknown> | null,
  level: AppleIapDebugLevel = 'info'
): Promise<AppleIapDebugEntry> {
  const entry: AppleIapDebugEntry = {
    id: `${Date.now().toString(36)}-${toDebugIdPart()}`,
    sessionId,
    step,
    level,
    timestamp: new Date().toISOString(),
    details: sanitizeAppleIapDebugDetails(details),
  };

  // Only builds with the debug panel keep a purchase trace, on the phone or in the system log.
  if (!APPLE_IAP_DEBUG_PANEL_ENABLED) return entry;

  const logPayload = entry.details ?? {};
  if (level === 'error') {
    console.error(`[AppleIAP:${sessionId}] ${step}`, logPayload);
  } else if (level === 'warning') {
    console.warn(`[AppleIAP:${sessionId}] ${step}`, logPayload);
  } else {
    console.info(`[AppleIAP:${sessionId}] ${step}`, logPayload);
  }

  try {
    const raw = await AsyncStorage.getItem(APPLE_IAP_DEBUG_STORAGE_KEY);
    const existing = raw ? (JSON.parse(raw) as AppleIapDebugEntry[]) : [];
    const next = [...(Array.isArray(existing) ? existing : []), entry].slice(
      -MAX_APPLE_IAP_DEBUG_EVENTS
    );
    await AsyncStorage.setItem(
      APPLE_IAP_DEBUG_STORAGE_KEY,
      JSON.stringify(next)
    );
  } catch {
    // Debug logging must never affect billing behavior.
  }

  return entry;
}

export async function readAppleIapDebugEvents(): Promise<AppleIapDebugEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(APPLE_IAP_DEBUG_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (entry): entry is AppleIapDebugEntry =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof entry.sessionId === 'string' &&
          typeof entry.step === 'string' &&
          typeof entry.timestamp === 'string'
      )
      .slice(-MAX_APPLE_IAP_DEBUG_EVENTS);
  } catch {
    return [];
  }
}

export function formatAppleIapDebugLabel(
  state?: AppleIapDebugState | null
): string | null {
  if (!state?.sessionId) {
    return null;
  }

  return `Debug ID ${state.sessionId} / ${state.step}`;
}
