import {
  buildEncryptedChatKeyMessage,
  buildEncryptedChatSnapshotMessages,
  createHistoryTitleFromMessages,
  decryptChatDocument,
  decryptChatHistoryDocument,
  deriveUserWrapKeyFromSignature,
  encryptChatDocument,
  encryptChatHistoryDocument,
} from '@/lib/chat/encryptedV2';

const SIGNATURE_HEX = '11'.repeat(65);

describe('encrypted chat v2 helpers', () => {
  it('builds the stable wallet-owned key challenge used across devices', () => {
    expect(
      buildEncryptedChatKeyMessage(
        '0x0000000000000000000000000000000000000009',
        'a'.repeat(64)
      )
    ).toBe(
      [
        'Pryv encrypted chat key v1',
        'wallet=0x0000000000000000000000000000000000000009',
        `userHash=${'a'.repeat(64)}`,
      ].join('\n')
    );
  });

  it('derives wrap keys from 0x-prefixed and bare 65-byte signatures', () => {
    const prefixed = deriveUserWrapKeyFromSignature(`0x${SIGNATURE_HEX}`);
    const bare = deriveUserWrapKeyFromSignature(SIGNATURE_HEX);

    expect(prefixed).toBeInstanceOf(Uint8Array);
    expect(prefixed).toHaveLength(32);
    expect(Array.from(prefixed)).toEqual(Array.from(bare));
  });

  it('rejects malformed encrypted chat key signatures clearly', () => {
    expect(() => deriveUserWrapKeyFromSignature('')).toThrow(
      'Missing wallet signature for encrypted chat key derivation'
    );
    expect(() => deriveUserWrapKeyFromSignature('0xabc')).toThrow(
      'Encrypted chat key signature must be even-length hex'
    );
    expect(() => deriveUserWrapKeyFromSignature('0xzz')).toThrow(
      'Encrypted chat key signature must contain only hex characters'
    );
    expect(() => deriveUserWrapKeyFromSignature('22'.repeat(64))).toThrow(
      'Encrypted chat key signature must be 65 bytes'
    );
  });

  it('builds encrypted snapshots from exact submitted and completed messages', () => {
    const snapshot = buildEncryptedChatSnapshotMessages({
      baseMessages: [
        { id: 'user-1', role: 'user', content: 'stale prompt', createdAt: 100 },
        { id: 'assistant-old', role: 'assistant', content: 'old answer', createdAt: 90 },
        { id: 'ignored', role: 'system', content: 'ignore me', createdAt: 95 },
      ],
      submittedUserMessage: {
        id: 'user-1',
        role: 'user',
        content: 'hello mobile',
        createdAt: 100,
      },
      completedAssistantMessage: {
        id: 'assistant-1',
        role: 'assistant',
        content: 'done',
        createdAt: 200,
      },
    });

    expect(snapshot.map((message) => message.id)).toEqual([
      'assistant-old',
      'user-1',
      'assistant-1',
    ]);
    expect(snapshot.find((message) => message.id === 'user-1')?.content).toBe('hello mobile');
    expect(snapshot.find((message) => message.id === 'assistant-1')?.content).toBe('done');
    expect(createHistoryTitleFromMessages(snapshot)).toBe('hello mobile');
  });

  it('round trips encrypted chat and history documents', () => {
    const wrapKey = deriveUserWrapKeyFromSignature(SIGNATURE_HEX);
    const chatDocument = encryptChatDocument({
      chatId: 'chat-1',
      revision: 1,
      createdAt: 100,
      updatedAt: 200,
      messages: [
        { id: 'user-1', role: 'user', content: 'hello', createdAt: 100 },
        { id: 'assistant-1', role: 'assistant', content: 'hi', createdAt: 200 },
      ],
      piiParameters: { PERSON_1: 'Alex' },
      userWrapKey: wrapKey,
    });
    const decryptedChat = decryptChatDocument(chatDocument, wrapKey);

    expect(decryptedChat.messages.map((message) => message.content)).toEqual(['hello', 'hi']);
    expect(decryptedChat.piiParameters).toEqual({ PERSON_1: 'Alex' });

    const historyDocument = encryptChatHistoryDocument({
      revision: 1,
      createdAt: 100,
      updatedAt: 200,
      items: [
        {
          id: 'chat-1',
          title: 'hello',
          createdAt: 100,
          updatedAt: 200,
          isPinned: true,
          pinnedAt: 150,
        },
      ],
      userWrapKey: wrapKey,
    });
    const decryptedHistory = decryptChatHistoryDocument(historyDocument, wrapKey);

    expect(decryptedHistory.items).toEqual([
      expect.objectContaining({
        id: 'chat-1',
        title: 'hello',
        isPinned: true,
        pinnedAt: 150,
      }),
    ]);
  });

  it('does not rely on Node-only base64url Buffer encoding', () => {
    const bufferFromSpy = jest.spyOn(Buffer, 'from');
    const bufferToStringSpy = jest.spyOn(Buffer.prototype, 'toString');
    const wrapKey = deriveUserWrapKeyFromSignature(SIGNATURE_HEX);

    const chatDocument = encryptChatDocument({
      chatId: 'chat-1',
      revision: 1,
      createdAt: 100,
      updatedAt: 200,
      messages: [{ id: 'user-1', role: 'user', content: 'hello', createdAt: 100 }],
      userWrapKey: wrapKey,
    });
    decryptChatDocument(chatDocument, wrapKey);

    const usedBase64UrlFrom = bufferFromSpy.mock.calls.some(
      (call) => (call as unknown[])[1] === 'base64url'
    );
    const usedBase64UrlToString = bufferToStringSpy.mock.calls.some(
      (call) => call[0] === 'base64url'
    );

    bufferFromSpy.mockRestore();
    bufferToStringSpy.mockRestore();

    expect(usedBase64UrlFrom).toBe(false);
    expect(usedBase64UrlToString).toBe(false);
  });
});

it('rejects V2 field purpose substitution and unsupported archive versions', () => {
  const key = deriveUserWrapKeyFromSignature(SIGNATURE_HEX);
  const now = 123;
  const doc = encryptChatDocument({ userWrapKey: key, chatId: 'one', revision: 1, updatedAt: now, createdAt: now,
    messages: [{ role: 'user', id: 'message', content: 'secret', createdAt: now }] });
  expect(() => decryptChatDocument({ ...doc, version: 3 as 2 }, key)).toThrow();
  const message = doc.messages[0];
  expect(() => decryptChatDocument({ ...doc, messages: [{ ...message, content: {
    ...message.content, aad: doc.encryption.aad,
  } }] }, key)).toThrow();
});
