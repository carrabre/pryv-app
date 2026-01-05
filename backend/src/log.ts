export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogContext {
  requestId?: string;
  jobId?: string;
  chatId?: string;
  userId?: string;
  route?: string;
  extra?: Record<string, unknown>;
}

const levelOrder: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const envLevel = (process.env.LOG_LEVEL || 'info').toLowerCase() as LogLevel;
const minLevel = levelOrder[envLevel] ?? levelOrder.info;

const safeJson = (value: unknown) => {
  try {
    return JSON.stringify(value);
  } catch {
    return '"[unserializable]"';
  }
};

export function log(level: LogLevel, event: string, ctx: LogContext = {}) {
  // Logging disabled for production app repo.
  void level;
  void event;
  void ctx;
  return;
}


