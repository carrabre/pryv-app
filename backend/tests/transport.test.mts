import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { duplexPair } from 'node:stream';
import { after, before, test } from 'node:test';
import { connect, createSecureContext, TLSSocket } from 'node:tls';
import { referenceTlsOptions, PQ_TLS13_CIPHERS } from '../src/transport.ts';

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
async function handshake(
  mode: string,
  offer?: string,
  servername = 'localhost',
  ciphers?: string,
  version: 'TLSv1.3' | 'TLSv1.2' = 'TLSv1.3',
) {
  const options = referenceTlsOptions({
    PRYV_TLS_MODE: mode, PRYV_TLS_KEY: keyPath, PRYV_TLS_CERT: certPath,
  });
  const [a, b] = duplexPair();
  const server = new TLSSocket(a, { isServer: true, secureContext: createSecureContext(options) });
  const wire: Buffer[] = [];
  b.on('data', (record) => wire.push(Buffer.from(record)));
  const client = connect({
    socket: b,
    servername,
    ca: readFileSync(certPath),
    minVersion: version,
    maxVersion: version,
    ecdhCurve: offer,
    ...(ciphers ? { ciphers } : {}),
  });
  try {
    return await new Promise<{ protocol: string | null; group: number; cipher: string | undefined; resumed: boolean }>((resolve, reject) => {
      server.once('error', reject);
      client.once('error', reject);
      client.once('secureConnect', () => {
        assert.ok(client.authorized);
        resolve({
          protocol: client.getProtocol(),
          group: selectedGroup(Buffer.concat(wire)),
          cipher: client.getCipher()?.standardName,
          resumed: client.isSessionReused(),
        });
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

test('hybrid TLS policies negotiate 256-bit PQ suites and block downgrades', async () => {
  const hybrid = 'X25519MLKEM768';
  const defaultPref = await handshake('hybrid-preferred');
  assert.equal(defaultPref.protocol, 'TLSv1.3');
  assert.equal(defaultPref.group, 0x11ec);
  assert.ok(PQ_TLS13_CIPHERS.split(':').includes(defaultPref.cipher ?? ''));
  assert.equal(defaultPref.resumed, false);

  const hybridPref = await handshake('hybrid-preferred', hybrid);
  assert.equal(hybridPref.protocol, 'TLSv1.3');
  assert.equal(hybridPref.group, 0x11ec);

  const fallbackPref = await handshake('hybrid-preferred', 'X25519');
  assert.equal(fallbackPref.protocol, 'TLSv1.3');
  assert.equal(fallbackPref.group, 0x001d);

  const strict = await handshake('hybrid-only', hybrid);
  assert.equal(strict.protocol, 'TLSv1.3');
  assert.equal(strict.group, 0x11ec);
  assert.equal(strict.resumed, false);
  assert.ok(PQ_TLS13_CIPHERS.split(':').includes(strict.cipher ?? ''));

  const chacha = await handshake('hybrid-only', hybrid, 'localhost', 'TLS_CHACHA20_POLY1305_SHA256');
  assert.equal(chacha.cipher, 'TLS_CHACHA20_POLY1305_SHA256');

  // Downgrade break attempts against hybrid-only MUST all fail!
  await assert.rejects(handshake('hybrid-only', hybrid, 'localhost', 'TLS_AES_128_GCM_SHA256'), /cipher|handshake/i);
  await assert.rejects(handshake('hybrid-only', 'X25519'), /key share|handshake failure/i);
  await assert.rejects(handshake('hybrid-only', 'X25519', 'localhost', undefined, 'TLSv1.2'), /protocol|version|handshake/i);
  await assert.rejects(handshake('hybrid-only', hybrid, 'wrong.example'), /cert.*altnames/i);
});
