import { log } from './log.js';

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
export async function sendExpoPush(messages: ExpoPushMessage[], ctx: PushContext = {}) {
  if (!messages || messages.length === 0) return;

  const url = 'https://exp.host/--/api/v2/push/send';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(messages),
    });
    const text = await res.text();
    if (!res.ok) {
      log('error', 'push.send_failed', {
        requestId: ctx.requestId,
        jobId: ctx.jobId,
        userId: ctx.userId,
        chatId: ctx.chatId,
        extra: { status: res.status, bodyPreview: text.slice(0, 300) },
      });
      return;
    }
    log('info', 'push.sent', {
      requestId: ctx.requestId,
      jobId: ctx.jobId,
      userId: ctx.userId,
      chatId: ctx.chatId,
      extra: { count: messages.length },
    });
  } catch (err) {
    log('error', 'push.send_exception', {
      requestId: ctx.requestId,
      jobId: ctx.jobId,
      userId: ctx.userId,
      chatId: ctx.chatId,
      extra: { error: String(err) },
    });
  }
}


