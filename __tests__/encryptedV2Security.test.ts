import { Buffer } from 'buffer';
import { hexToBytes } from '@noble/hashes/utils';
import fixture from './fixtures/archive-interop.json';
import {
  decryptChatDocument,
  encryptChatDocument,
} from '@/lib/chat/encryptedV2';
import { openOfflineBackup } from '@/lib/chat/recoveryBackup';

const filledBytes = (seed: number) =>
  Uint8Array.from({ length: 32 }, (_, idx) => (seed + idx) % 256);

describe('Post-quantum / AEAD E2EE break attempts (encryptedV2 & offline backup)', () => {
  it('rejects all-zero 32-byte keys for encryption and decryption', () => {
    const zeroKey = new Uint8Array(32);
    const wrapKey = filledBytes(11);
    const chatKey = filledBytes(22);

    expect(() =>
      encryptChatDocument({
        chatId: 'chat-zero-1',
        revision: 1,
        createdAt: 1,
        updatedAt: 2,
        messages: [{ id: 'm1', role: 'user', createdAt: 1, content: 'hi' }],
        piiParameters: {},
        chatKey: zeroKey,
        userWrapKey: wrapKey,
      })
    ).toThrow(/all-zero/i);

    expect(() =>
      encryptChatDocument({
        chatId: 'chat-zero-2',
        revision: 1,
        createdAt: 1,
        updatedAt: 2,
        messages: [{ id: 'm1', role: 'user', createdAt: 1, content: 'hi' }],
        piiParameters: {},
        chatKey,
        userWrapKey: zeroKey,
      })
    ).toThrow(/all-zero/i);

    const doc = encryptChatDocument({
      chatId: 'chat-valid',
      revision: 1,
      createdAt: 10,
      updatedAt: 20,
      messages: [{ id: 'm1', role: 'user', createdAt: 10, content: 'pq payload' }],
      piiParameters: { '<PERSON_1>': 'Ada' },
      chatKey,
      userWrapKey: wrapKey,
    });
    expect(() => decryptChatDocument(doc, zeroKey, doc.chatId)).toThrow(/all-zero/i);
  });

  it('rejects ciphertext truncation, nonce bit-flips, blank/tampered AAD, padding, and cross-chat swaps', () => {
    const wrapKey = filledBytes(31);
    const doc = encryptChatDocument({
      chatId: 'chat-a',
      revision: 1,
      createdAt: 10,
      updatedAt: 20,
      messages: [{ id: 'm1', role: 'user', createdAt: 10, content: 'confidential prompt' }],
      piiParameters: { '<EMAIL_1>': 'ada@example.com' },
      chatKey: filledBytes(32),
      userWrapKey: wrapKey,
    });

    // Blank AAD rejected.
    const blankAad = JSON.parse(JSON.stringify(doc));
    blankAad.messages[0].content.aad = '';
    expect(() => decryptChatDocument(blankAad, wrapKey, blankAad.chatId)).toThrow(/context/i);

    // Non-canonical base64url padding rejected.
    const paddedNonce = JSON.parse(JSON.stringify(doc));
    paddedNonce.messages[0].content.nonce += '=';
    expect(() => decryptChatDocument(paddedNonce, wrapKey, paddedNonce.chatId)).toThrow(/base64url/i);

    // Truncated Poly1305 tag rejected.
    const truncated = JSON.parse(JSON.stringify(doc));
    const ctBuf = Buffer.from(truncated.messages[0].content.ciphertext, 'base64url');
    truncated.messages[0].content.ciphertext = ctBuf.subarray(0, ctBuf.length - 3).toString('base64url');
    expect(() => decryptChatDocument(truncated, wrapKey, truncated.chatId)).toThrow();

    // Bit-flipped nonce rejected.
    const flippedNonce = JSON.parse(JSON.stringify(doc));
    const nonceBuf = Buffer.from(flippedNonce.messages[0].content.nonce, 'base64url');
    nonceBuf[0] ^= 0x01;
    flippedNonce.messages[0].content.nonce = nonceBuf.toString('base64url');
    expect(() => decryptChatDocument(flippedNonce, wrapKey, flippedNonce.chatId)).toThrow();

    // Cross-chat key swap fails.
    const docB = encryptChatDocument({
      chatId: 'chat-b',
      revision: 1,
      createdAt: 10,
      updatedAt: 20,
      messages: [{ id: 'm2', role: 'user', createdAt: 10, content: 'other' }],
      piiParameters: {},
      chatKey: filledBytes(44),
      userWrapKey: wrapKey,
    });
    const swapped = JSON.parse(JSON.stringify(doc));
    swapped.encryption = docB.encryption;
    expect(() => decryptChatDocument(swapped, wrapKey, swapped.chatId)).toThrow();
  });

  it('rejects JWE compact backup downgrade and tag tampering', () => {
    const jweParts = fixture.jwe.split('.');
    expect(jweParts).toHaveLength(5);

    // Downgrade JWE encryption algorithm header from A256GCM -> A128GCM.
    const header = JSON.parse(Buffer.from(jweParts[0], 'base64url').toString('utf8'));
    const downgradedHeader = Buffer.from(
      JSON.stringify({ ...header, enc: 'A128GCM' }),
      'utf8'
    ).toString('base64url');
    const downgradedJwe = [downgradedHeader, ...jweParts.slice(1)].join('.');
    expect(() => openOfflineBackup(downgradedJwe, fixture.recoveryKey)).toThrow(/Unsupported backup/);

    // Flip 1 byte in authentication tag.
    const tagBuf = Buffer.from(jweParts[4], 'base64url');
    tagBuf[0] ^= 0xff;
    const tamperedTagJwe = [...jweParts.slice(0, 4), tagBuf.toString('base64url')].join('.');
    expect(() => openOfflineBackup(tamperedTagJwe, fixture.recoveryKey)).toThrow();

    // Wrong 256-bit key rejected.
    expect(() =>
      openOfflineBackup(fixture.jwe, Buffer.from(hexToBytes('11'.repeat(32))).toString('hex'))
    ).toThrow();
  });
});
