import { isVerifiedOnlyBuild } from '@/lib/pii/inferencePolicy';

type StoredMessage = { id?: unknown; role?: unknown; content?: unknown; createdAt?: unknown } | null | undefined;

const isAnswer = (message: StoredMessage) =>
  (message?.role === 'assistant' || message?.role === 'Assistant') &&
  typeof message?.content === 'string' &&
  message.content.trim().length > 0;

/**
 * Whether a stored chat already holds the answer to a pending prompt. Verified-only builds accept
 * only the assistant message with the id the request announced, never the latest assistant
 * message, so a stale earlier answer cannot complete a new prompt (docs/SEALED_INFERENCE.md,
 * "Client modes"). Default builds keep the anchor and timestamp heuristic.
 */
export function hasStoredAnswer(
  messageList: StoredMessage[] | undefined | null,
  pending: { assistantMessageId?: string | null; anchorMessageId?: string | null; anchorStartedAt?: number | null }
): boolean {
  const list = Array.isArray(messageList) ? messageList : [];
  if (isVerifiedOnlyBuild()) {
    const { assistantMessageId } = pending;
    return Boolean(assistantMessageId) && list.some((message) => message?.id === assistantMessageId && isAnswer(message));
  }
  if (list.length === 0) {
    return false;
  }

  const { anchorMessageId, anchorStartedAt } = pending;
  if (anchorMessageId) {
    const anchorIdx = list.findIndex((message) => message?.id === anchorMessageId);
    if (anchorIdx >= 0) {
      return list.slice(anchorIdx + 1).some(isAnswer);
    }
  }

  if (typeof anchorStartedAt === 'number' && anchorStartedAt > 0) {
    return list.some((message) => {
      const createdAt = typeof message?.createdAt === 'number' ? message.createdAt : 0;
      return isAnswer(message) && createdAt >= anchorStartedAt;
    });
  }

  return list.some(isAnswer);
}
