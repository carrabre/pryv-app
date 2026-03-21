import { dedupeMessagesById } from '@/utils/chatHydration';

describe('dedupeMessagesById', () => {
  it('keeps the first-seen order while removing duplicate ids', () => {
    const messages = dedupeMessagesById([
      { id: 'user-1', content: 'hello', createdAt: 10 },
      { id: 'assistant-1', content: 'first answer', createdAt: 20 },
      { id: 'assistant-1', content: 'richer answer', createdAt: 30, metadata: { piiSegments: [] } },
    ]);

    expect(messages).toHaveLength(2);
    expect(messages.map((message) => message.id)).toEqual(['user-1', 'assistant-1']);
    expect(messages[1]?.content).toBe('richer answer');
  });

  it('prefers the richer duplicate payload', () => {
    const messages = dedupeMessagesById([
      { id: 'assistant-1', content: 'short', createdAt: 10 },
      {
        id: 'assistant-1',
        content: 'short',
        createdAt: 20,
        attachments: [{ type: 'image' }],
        metadata: { piiSegments: [{ start: 0, end: 1 }] },
      },
    ]);

    expect(messages).toHaveLength(1);
    expect(messages[0]?.createdAt).toBe(20);
    expect(messages[0]?.attachments).toHaveLength(1);
    expect(messages[0]?.metadata).toEqual({ piiSegments: [{ start: 0, end: 1 }] });
  });
});
