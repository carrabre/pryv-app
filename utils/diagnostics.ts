import AsyncStorage from '@react-native-async-storage/async-storage';

type DiagEvent = {
  ts: number;
  type: string;
  data?: Record<string, unknown>;
};

const KEY = 'pryv:diagnostics:v1';
const MAX_EVENTS = 200;

let cache: DiagEvent[] | null = null;
let loadInFlight: Promise<DiagEvent[]> | null = null;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const sanitizeValue = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return value.length > 200 ? `${value.slice(0, 197)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((v) => sanitizeValue(v));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // Never store raw prompt/content/PII.
      if (/^(prompt|content|text|message)$/i.test(k)) continue;
      out[k] = sanitizeValue(v);
    }
    return out;
  }
  return String(value);
};

const sanitizeData = (data?: Record<string, unknown>): Record<string, unknown> | undefined => {
  if (!data) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (/^(prompt|content|text|message)$/i.test(k)) continue;
    out[k] = sanitizeValue(v);
  }
  return out;
};

const load = async (): Promise<DiagEvent[]> => {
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

const persist = async (events: DiagEvent[]) => {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(events));
  } catch {
    // Best-effort only.
  }
};

export async function diagLog(type: string, data?: Record<string, unknown>) {
  try {
    const events = await load();
    const next: DiagEvent = { ts: Date.now(), type, data: sanitizeData(data) };
    const updated = [...events, next].slice(-MAX_EVENTS);
    cache = updated;
    await persist(updated);
  } catch {
    // Best-effort only.
  }
}

export async function diagClear() {
  cache = [];
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export async function diagGetNdjson(): Promise<string> {
  const events = await load();
  return events.map((e) => JSON.stringify(e)).join('\n');
}

