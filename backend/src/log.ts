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

const redactId = (value?: string) => {
  if (!value) return undefined;
  if (value.length <= 12) return value;
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
};

const safeJson = (value: unknown) => {
  try {
    return JSON.stringify(value);
  } catch {
    return '"[unserializable]"';
  }
};

export function log(level: LogLevel, event: string, ctx: LogContext = {}) {
  if ((levelOrder[level] ?? 999) < minLevel) {
    return;
  }

  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    requestId: ctx.requestId || undefined,
    jobId: ctx.jobId || undefined,
    chatId: redactId(ctx.chatId),
    userId: redactId(ctx.userId),
    route: ctx.route || undefined,
    extra: ctx.extra || undefined,
  };

  const line = safeJson(payload);
  // eslint-disable-next-line no-console
  if (level === 'error') console.error(line);
  // eslint-disable-next-line no-console
  else if (level === 'warn') console.warn(line);
  // eslint-disable-next-line no-console
  else console.log(line);
}

