import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { duplexPair } from 'node:stream';
import { after, before, test } from 'node:test';
import { connect, createSecureContext, TLSSocket } from 'node:tls';
import { referenceTlsOptions } from '../src/transport.ts';

let directory: string;
let keyPath: string;
let certPath: string;

before(() => {
  directory = mkdtempSync(join(tmpdir(), 'pryv-tls-'));
  keyPath = join(directory, 'key.pem');
  certPath = join(directory, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes',
    '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost',
  ], { stdio: 'ignore' });
});
after(() => rmSync(directory, { recursive: true, force: true }));

// Node does not expose a negotiated name for hybrid groups on every supported build.
// Read the key_share extension in the final TLS 1.3 ServerHello (RFC 8446 section 4.2.8).
function selectedGroup(wire: Buffer): number {
  for (let record = 0; record + 5 <= wire.length;) {
    const end = record + 5 + wire.readUInt16BE(record + 3);
    if (wire[record] === 22 && wire[record + 5] === 2) {
      const sessionIdLength = wire[record + 43];
      let extension = record + 49 + sessionIdLength;
      while (extension + 4 <= end) {
        const type = wire.readUInt16BE(extension);
        const length = wire.readUInt16BE(extension + 2);
        if (type === 51 && length > 2) return wire.readUInt16BE(extension + 4);
        extension += 4 + length;
      }
    }
    record = end;
  }
  throw new Error('ServerHello did not contain a key share.');
}

// Real TLS records over paired streams. No network, credentials, or external CA required.
async function handshake(mode: string, offer?: string, servername = 'localhost') {
  const options = referenceTlsOptions({
    PRYV_TLS_MODE: mode, PRYV_TLS_KEY: keyPath, PRYV_TLS_CERT: certPath,
  });
  const [a, b] = duplexPair();
  const server = new TLSSocket(a, { isServer: true, secureContext: createSecureContext(options) });
  const wire: Buffer[] = [];
  b.on('data', (record) => wire.push(Buffer.from(record)));
  const client = connect({
    socket: b, servername, ca: readFileSync(certPath), minVersion: 'TLSv1.3', ecdhCurve: offer,
  });
  try {
    return await new Promise<{ protocol: string | null; group: number }>((resolve, reject) => {
      server.once('error', reject);
      client.once('error', reject);
      client.once('secureConnect', () => {
        assert.ok(client.authorized);
        resolve({ protocol: client.getProtocol(), group: selectedGroup(Buffer.concat(wire)) });
      });
    });
  } finally {
    client.destroy();
    server.destroy();
    a.destroy();
    b.destroy();
  }
}

test('TLS configuration fails closed on partial credentials or unknown policy', () => {
  assert.equal(referenceTlsOptions({}), undefined);
  for (const env of [{ PRYV_TLS_MODE: 'typo' }, { PRYV_TLS_CERT: certPath }, { PRYV_TLS_MODE: 'hybrid-only' }]) {
    assert.throws(() => referenceTlsOptions(env));
  }
});

test('hybrid TLS policies negotiate the offered group and authenticate the host', async () => {
  const hybrid = 'X25519MLKEM768';
  assert.deepEqual(await handshake('hybrid-preferred'), { protocol: 'TLSv1.3', group: 0x11ec });
  assert.deepEqual(await handshake('hybrid-preferred', hybrid), { protocol: 'TLSv1.3', group: 0x11ec });
  assert.deepEqual(await handshake('hybrid-preferred', 'X25519'), { protocol: 'TLSv1.3', group: 0x001d });
  assert.deepEqual(await handshake('hybrid-only', hybrid), { protocol: 'TLSv1.3', group: 0x11ec });
  await assert.rejects(handshake('hybrid-only', 'X25519'), /key share|handshake failure/i);
  await assert.rejects(handshake('hybrid-only', hybrid, 'wrong.example'), /cert.*altnames/i);
});
