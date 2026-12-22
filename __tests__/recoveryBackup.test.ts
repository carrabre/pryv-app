import { Buffer } from 'buffer';
import fixture from './fixtures/archive-interop.json';
import { hexToBytes } from '@noble/hashes/utils';
import { createOfflineBackup, openOfflineBackup, restoreV3 } from '@/lib/chat/recoveryBackup';

const { source, archive, recoveryKey, expected } = fixture;

describe('offline recovery interoperability', () => {
  it.each([JSON.stringify(archive), fixture.jwe])('opens an independent reference file', (token) => {
    const snapshot = openOfflineBackup(token, recoveryKey);
    expect(snapshot.account).toBe(source.userId);
    expect(snapshot.history.items[0].title).toBe(expected.historyTitle);
    expect(snapshot.chats[0].messages[0].content).toBe(expected.userMessage);
    expect(snapshot.chats[0].messages[1].summary).toBe(expected.assistantSummary);
    expect(snapshot.chats[0].piiParameters).toEqual(expected.piiParameters);
  });

  it('accepts the reference CLI key encoding and preserves source metadata', () => {
    const referenceKey = Buffer.from(recoveryKey, 'hex').toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    expect(openOfflineBackup(JSON.stringify(archive), referenceKey).account).toBe(source.userId);
    const changed = JSON.parse(JSON.stringify(source));
    changed.chats[0].document.messages[0].metadata = { attachmentId: 'ref' };
    const made = createOfflineBackup(changed, source.userId, hexToBytes(fixture.wrapKey));
    expect(openOfflineBackup(made.token, made.recoveryKey).chats[0].messages[0]).toMatchObject({ metadata: { attachmentId: 'ref' } });
  });

  it('refuses unknown encrypted fields instead of retaining wallet-dependent data', () => {
    const changed = JSON.parse(JSON.stringify(source));
    changed.chats[0].document.extra = changed.chats[0].document.messages[0].content;
    expect(() => createOfflineBackup(changed, source.userId, hexToBytes(fixture.wrapKey))).toThrow('Unsupported encrypted field');
  });

  it.each(['2', 'v2'])('recovers indexed documents using the TEE’s legacy %s version marker', (version) => {
    const legacy = {
      ...source,
      history: { ...source.history, document: { ...source.history.document, version } },
      chats: source.chats.map((entry) => ({ ...entry, document: { ...entry.document, version } })),
    };
    const made = createOfflineBackup(legacy, source.userId, hexToBytes(fixture.wrapKey));
    expect(openOfflineBackup(made.token, made.recoveryKey).history.items[0].title).toBe(expected.historyTitle);
  });

  it('generates independent roots and recovery credentials for each local snapshot', () => {
    const make = () => createOfflineBackup(source, source.userId, hexToBytes(fixture.wrapKey));
    const first = make();
    const second = make();
    expect(first.recoveryKey).not.toBe(second.recoveryKey);
    expect(first.token).not.toContain(expected.historyTitle);
    expect(() => openOfflineBackup(first.token, second.recoveryKey)).toThrow();
    expect(openOfflineBackup(first.token, first.recoveryKey).chats).toHaveLength(1);
  });

  it('rejects substitution, unknown suites, incomplete inventory and wrong accounts', () => {
    const key = hexToBytes(recoveryKey);
    for (const changed of [
      { ...archive, suite: 'unknown' }, { ...archive, epoch: 2 },
      { ...archive, generation: '0'.repeat(32) }, { ...archive, documents: [...archive.documents].reverse() },
      { ...archive, documents: archive.documents.slice(1) }, { ...archive, recovery: archive.index },
    ]) expect(() => restoreV3(changed, source.userId, key)).toThrow();
    expect(() => restoreV3(archive, '0'.repeat(64), key)).toThrow();
    for (const changed of [
      { ...source, format: 'pryv.encrypted_chat_export.v1' }, { ...source, chats: [] },
      { ...source, missingChatIds: ['missing'] }, { ...source, chats: [...source.chats, ...source.chats] },
    ]) expect(() => createOfflineBackup(changed, source.userId, hexToBytes(fixture.wrapKey))).toThrow();
  });
});
