type MessageLike = {
  id?: string | null;
  content?: string | null;
  createdAt?: number | null;
  attachments?: readonly unknown[] | null;
  metadata?: object | null;
};

const scoreMessageRichness = (message: MessageLike): number => {
  const contentLength = typeof message.content === 'string' ? message.content.length : 0;
  const attachmentCount = Array.isArray(message.attachments) ? message.attachments.length : 0;
  const metadataCount =
    message.metadata && typeof message.metadata === 'object'
      ? Object.keys(message.metadata).length
      : 0;

  return contentLength + attachmentCount * 100 + metadataCount * 25;
};

const pickPreferredDuplicate = <T extends MessageLike>(current: T, candidate: T): T => {
  const currentScore = scoreMessageRichness(current);
  const candidateScore = scoreMessageRichness(candidate);

  if (candidateScore > currentScore) {
    return candidate;
  }

  if (candidateScore < currentScore) {
    return current;
  }

  const currentCreatedAt = typeof current.createdAt === 'number' ? current.createdAt : 0;
  const candidateCreatedAt = typeof candidate.createdAt === 'number' ? candidate.createdAt : 0;
  if (candidateCreatedAt > currentCreatedAt) {
    return candidate;
  }

  return current;
};

export function dedupeMessagesById<T extends MessageLike>(messages: T[]): T[] {
  const orderedIds: string[] = [];
  const deduped = new Map<string, T>();
  const withoutIds: T[] = [];

  messages.forEach((message) => {
    const normalizedId = typeof message.id === 'string' ? message.id.trim() : '';
    if (!normalizedId) {
      withoutIds.push(message);
      return;
    }

    const existing = deduped.get(normalizedId);
    if (!existing) {
      orderedIds.push(normalizedId);
      deduped.set(normalizedId, message);
      return;
    }

    deduped.set(normalizedId, pickPreferredDuplicate(existing, message));
  });

  return [
    ...orderedIds
      .map((messageId) => deduped.get(messageId))
      .filter((message): message is T => Boolean(message)),
    ...withoutIds,
  ];
}
