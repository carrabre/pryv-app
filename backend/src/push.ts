export interface PushContext {
  requestId?: string;
  jobId?: string;
  userId?: string;
  chatId?: string;
}

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: 'default' | null;
  priority?: 'default' | 'normal' | 'high';
}

const EXPO_PUSH_TOKEN_RE = /^Expo(?:nent)?PushToken\[[A-Za-z0-9._-]{1,256}\]$/;

export function isValidExpoPushToken(token: string): boolean {
  return EXPO_PUSH_TOKEN_RE.test(token.trim());
}

/**
 * Sends Expo push notifications.
 *
 * In production, consider:
 * - validating tokens (`ExponentPushToken[...]`)
 * - handling receipts (`/api/v2/push/getReceipts`)
 * - retries/backoff
 */
export async function sendExpoPush(messages: ExpoPushMessage[], _ctx: PushContext = {}) {
  if (!messages || messages.length === 0) return;
  const validMessages = messages.filter(
    (msg) => typeof msg?.to === 'string' && isValidExpoPushToken(msg.to)
  );
  if (validMessages.length === 0) return;

  const url = 'https://exp.host/--/api/v2/push/send';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validMessages),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    await res.text();
    if (!res.ok) {
      return;
    }
  } catch {}
}

