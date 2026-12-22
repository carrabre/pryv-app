import {
  clearUserWrapKeyCache,
  getUserWrapKey,
  buildEncryptedChatSnapshotMessages,
  createHistoryTitleFromMessages,
  decryptChatDocument,
  decryptChatHistoryDocument,
  encryptChatDocument,
  encryptChatHistoryDocument,
} from '@/lib/chat/encryptedV2';

const WRAP_KEY = new Uint8Array(32).fill(0x11);

describe('encrypted chat v2 helpers', () => {
  it('protects cached keys against wipe by an export caller and session changes', async () => {
    const identity = {
      walletAddress: '0x0000000000000000000000000000000000000009',
      userHash: 'a'.repeat(64),
      loadKey: jest.fn(async () => WRAP_KEY.slice()),
    };
    const first = getUserWrapKey(identity);
    clearUserWrapKeyCache();
    await expect(first).rejects.toThrow('Wallet session changed');
    const [a, b] = await Promise.all([getUserWrapKey(identity), getUserWrapKey(identity)]);
    a.fill(0);
    expect(b).toEqual(WRAP_KEY.slice());
    expect(await getUserWrapKey(identity)).toEqual(b);
    clearUserWrapKeyCache();
  });

  it('round trips encrypted chat and history documents', () => {
    const wrapKey = WRAP_KEY.slice();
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
    const decryptedChat = decryptChatDocument(chatDocument, wrapKey, 'chat-1');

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
    const wrapKey = WRAP_KEY.slice();

    const chatDocument = encryptChatDocument({
      chatId: 'chat-1',
      revision: 1,
      createdAt: 100,
      updatedAt: 200,
      messages: [{ id: 'user-1', role: 'user', content: 'hello', createdAt: 100 }],
      userWrapKey: wrapKey,
    });
    decryptChatDocument(chatDocument, wrapKey, 'chat-1');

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
  const key = WRAP_KEY.slice();
  const now = 123;
  const doc = encryptChatDocument({ userWrapKey: key, chatId: 'one', revision: 1, updatedAt: now, createdAt: now,
    messages: [{ role: 'user', id: 'message', content: 'secret', createdAt: now }] });
  expect(() => decryptChatDocument({ ...doc, version: 3 as 2 }, key, 'one')).toThrow();
  const message = doc.messages[0];
  expect(() => decryptChatDocument({ ...doc, messages: [{ ...message, content: {
    ...message.content, aad: doc.encryption.aad,
  } }] }, key, 'one')).toThrow();
  // A whole document served for another chat is refused before decryption.
  expect(decryptChatDocument(doc, key, 'one').messages[0].content).toBe('secret');
  expect(() => decryptChatDocument(doc, key, 'two')).toThrow(/another chat/);
});
