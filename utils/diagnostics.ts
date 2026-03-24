import AsyncStorage from '@react-native-async-storage/async-storage';

type DiagEvent = {
  ts: number;
  type: string;
  data?: Record<string, unknown>;
};

const KEY = 'pryv:diagnostics:v1';
const SETTINGS_KEY = 'pryv:diagnostics:settings:v1';
const MAX_EVENTS = 200;
const rawDiagnosticsFlag =
  process.env.EXPO_PUBLIC_ENABLE_DIAGNOSTICS ||
  process.env.EXPO_PUBLIC_DIAGNOSTICS_ENABLED;
export const DIAGNOSTICS_ENABLED =
  rawDiagnosticsFlag === '1' || rawDiagnosticsFlag === 'true';

let cache: DiagEvent[] | null = null;
let loadInFlight: Promise<DiagEvent[]> | null = null;

export type DiagSettings = {
  verbose: boolean;
};

let settingsCache: DiagSettings | null = null;
let settingsLoadInFlight: Promise<DiagSettings> | null = null;

type DiagSubscriber = (nextEvent: DiagEvent, allEvents: DiagEvent[]) => void;
const subscribers = new Set<DiagSubscriber>();

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const alwaysDropKey = (key: string) =>
  /^(prompt|content|text|message|dataUrl|base64|images|pdfs|attachments|file|files|blob|binary|signature|sig|auth|authmessage|token|wallet(address)?|user(id|hash)?|url|query|string|requesturl|deeplink|redirect|session(id)?|cookie|authorization)$/i.test(
    key
  );

const shouldDropKey = (key: string, verbose: boolean) => {
  if (alwaysDropKey(key)) return true;
  if (verbose) return false;
  // Non-verbose: drop noisy / potentially sensitive payload blobs.
  return /^(payload|body|headers|request|response|stack|trace|raw)$/i.test(key);
};

const sanitizeValue = (
  value: unknown,
  options: { verbose: boolean; depth: number; seen: WeakSet<object> }
): unknown => {
  const { verbose, depth, seen } = options;
  const maxDepth = verbose ? 6 : 4;
  const maxString = verbose ? 1000 : 200;
  const maxArray = verbose ? 50 : 25;
  const maxObjectKeys = verbose ? 60 : 30;

  if (depth > maxDepth) {
    return '[max_depth]';
  }

  if (typeof value === 'string') {
    return value.length > maxString ? `${value.slice(0, Math.max(0, maxString - 1))}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, maxArray).map((v) => sanitizeValue(v, { verbose, depth: depth + 1, seen }));
  }
  if (isPlainObject(value)) {
    if (seen.has(value as object)) {
      return '[circular]';
    }
    seen.add(value as object);
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value).slice(0, maxObjectKeys);
    for (const [k, v] of entries) {
      if (shouldDropKey(k, verbose)) continue;
      out[k] = sanitizeValue(v, { verbose, depth: depth + 1, seen });
    }
    return out;
  }
  return String(value);
};

const sanitizeData = (
  data: Record<string, unknown> | undefined,
  settings: DiagSettings
): Record<string, unknown> | undefined => {
  if (!data) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (shouldDropKey(k, settings.verbose)) continue;
    out[k] = sanitizeValue(v, { verbose: settings.verbose, depth: 0, seen: new WeakSet() });
  }
  return out;
};

const load = async (): Promise<DiagEvent[]> => {
  if (!DIAGNOSTICS_ENABLED) {
    cache = [];
    return cache;
  }
  if (cache) return cache;
  if (loadInFlight) return loadInFlight;
  loadInFlight = (async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (!raw) {
        cache = [];
        return cache;
      }
      const parsed = JSON.parse(raw);
      cache = Array.isArray(parsed) ? (parsed as DiagEvent[]) : [];
      return cache;
    } catch {
      cache = [];
      return cache;
    } finally {
      loadInFlight = null;
    }
  })();
  return loadInFlight;
};

const loadSettings = async (): Promise<DiagSettings> => {
  if (!DIAGNOSTICS_ENABLED) {
    settingsCache = { verbose: false };
    return settingsCache;
  }
  if (settingsCache) return settingsCache;
  if (settingsLoadInFlight) return settingsLoadInFlight;
  settingsLoadInFlight = (async () => {
    try {
      const raw = await AsyncStorage.getItem(SETTINGS_KEY);
      if (!raw) {
        settingsCache = { verbose: false };
        return settingsCache;
      }
      const parsed = JSON.parse(raw);
      const verbose = Boolean((parsed as any)?.verbose);
      settingsCache = { verbose };
      return settingsCache;
    } catch {
      settingsCache = { verbose: false };
      return settingsCache;
    } finally {
      settingsLoadInFlight = null;
    }
  })();
  return settingsLoadInFlight;
};

const persist = async (events: DiagEvent[]) => {
  if (!DIAGNOSTICS_ENABLED) {
    return;
  }
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(events));
  } catch {
    // Best-effort only.
  }
};

const persistSettings = async (settings: DiagSettings) => {
  if (!DIAGNOSTICS_ENABLED) {
    return;
  }
  try {
    await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Best-effort only.
  }
};

export async function diagLog(type: string, data?: Record<string, unknown>) {
  if (!DIAGNOSTICS_ENABLED) {
    return;
  }
  try {
    const settings = await loadSettings();
    const events = await load();
    const next: DiagEvent = { ts: Date.now(), type, data: sanitizeData(data, settings) };
    const updated = [...events, next].slice(-MAX_EVENTS);
    cache = updated;
    await persist(updated);
    // Notify any UI subscribers (best-effort).
    for (const listener of subscribers) {
      try {
        listener(next, updated);
      } catch {
        // ignore
      }
    }
  } catch {
    // Best-effort only.
  }
}

export async function diagClear() {
  if (!DIAGNOSTICS_ENABLED) {
    cache = [];
    return;
  }
  cache = [];
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export async function diagGetEvents(): Promise<DiagEvent[]> {
  if (!DIAGNOSTICS_ENABLED) {
    return [];
  }
  return await load();
}

export async function diagGetNdjson(): Promise<string> {
  if (!DIAGNOSTICS_ENABLED) {
    return '';
  }
  const events = await load();
  return events.map((e) => JSON.stringify(e)).join('\n');
}

export async function diagGetSettings(): Promise<DiagSettings> {
  if (!DIAGNOSTICS_ENABLED) {
    return { verbose: false };
  }
  return await loadSettings();
}

export async function diagSetSettings(next: Partial<DiagSettings> | ((prev: DiagSettings) => DiagSettings)) {
  if (!DIAGNOSTICS_ENABLED) {
    return;
  }
  try {
    const prev = await loadSettings();
    const updated = typeof next === 'function' ? next(prev) : { ...prev, ...next };
    settingsCache = { verbose: Boolean(updated.verbose) };
    await persistSettings(settingsCache);
  } catch {
    // Best-effort only.
  }
}

export function diagSubscribe(listener: DiagSubscriber): () => void {
  if (!DIAGNOSTICS_ENABLED) {
    return () => {};
  }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}
