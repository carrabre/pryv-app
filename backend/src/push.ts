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

  const url = 'https://exp.host/--/api/v2/push/send';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(messages),
    });
    await res.text();
    if (!res.ok) {
      return;
    }
  } catch {}
}

