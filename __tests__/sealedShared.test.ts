import fs from 'fs';
import path from 'path';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';
import vectors from './fixtures/sealed-v1-vectors.json';
import nitro from './fixtures/nitro-documents.json';
import { fromBase64, SealedError } from '@/lib/sealed/bytes';
import { AWS_NITRO_ROOT_G1, verifyNitroDocument } from '@/lib/sealed/nitro';
import { checkVectors, type Vectors } from '@/lib/sealed/vectors';

// lib/sealed is copied byte for byte from pryv-chat-ui. These are the mobile copies of its checks.
const WEB_SEALED = path.resolve(__dirname, '../../pryv-chat-ui/lib/sealed');
const MOBILE_SEALED = path.resolve(__dirname, '../lib/sealed');
const modules = (dir: string) => fs.readdirSync(dir).filter((name) => /^[a-z0-9-]+\.ts$/.test(name) && !name.endsWith('.test.ts')).sort();
const digest = (file: string) => bytesToHex(sha256(new Uint8Array(fs.readFileSync(file))));

describe('pryv.sealed.v1 shared module', () => {
  // Runs when pryv-chat-ui is checked out next to this repo.
  (fs.existsSync(WEB_SEALED) ? it : it.skip)('is a byte-for-byte copy of pryv-chat-ui/lib/sealed', () => {
    expect(modules(MOBILE_SEALED)).toEqual(modules(WEB_SEALED));
    for (const name of modules(WEB_SEALED)) {
      expect(`${name} ${digest(path.join(MOBILE_SEALED, name))}`).toBe(`${name} ${digest(path.join(WEB_SEALED, name))}`);
    }
  });

  it('reproduces every field of the shared vectors', () => {
    expect(() => checkVectors(vectors as Vectors)).not.toThrow();
  });

  it('pins the published AWS Nitro Enclaves Root G1 fingerprint', () => {
    expect(bytesToHex(sha256(AWS_NITRO_ROOT_G1))).toBe(
      '641a0321a3e244efe456463195d606317ed7cdcc3c1756e09893f3c68f79bb5b'
    );
  });

  it.each(nitro.documents)('verifies the real AWS document $name at its own timestamp', ({ document, timestamp }) => {
    const bytes = fromBase64(document);
    const verified = verifyNitroDocument(bytes, AWS_NITRO_ROOT_G1, timestamp);
    expect(verified.timestamp).toBe(timestamp);
    expect(verified.cabundle).toHaveLength(4);
    expect(verified.pcrs.size).toBe(16);
    // The leaf certificate expired hours after the document was issued.
    expect(() => verifyNitroDocument(bytes, AWS_NITRO_ROOT_G1, timestamp + 30 * 86_400_000)).toThrow(SealedError);
  });
});
