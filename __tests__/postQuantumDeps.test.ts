import { p384 } from '@noble/curves/nist.js';
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

// These packages are ESM-only. This guards the Jest transformIgnorePatterns entry.
it('runs X-Wing, ML-DSA-65 and ECDSA P-384 from the ESM-only noble packages', () => {
  const msg = new TextEncoder().encode('pryv.sealed.v1');
  const kem = ml_kem768_x25519.keygen();
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(kem.publicKey);
  expect([kem.secretKey.length, kem.publicKey.length, cipherText.length]).toEqual([32, 1216, 1120]);
  expect(ml_kem768_x25519.decapsulate(cipherText, kem.secretKey)).toEqual(sharedSecret);

  const dsa = ml_dsa65.keygen();
  const dsaSig = ml_dsa65.sign(msg, dsa.secretKey);
  expect(dsa.publicKey.length).toBe(1952);
  expect(ml_dsa65.verify(dsaSig, msg, dsa.publicKey)).toBe(true);
  expect(ml_dsa65.verify(dsaSig, msg.slice(1), dsa.publicKey)).toBe(false);

  const ec = p384.keygen();
  const point = p384.getPublicKey(ec.secretKey, false);
  const der = p384.sign(msg, ec.secretKey, { format: 'der' });
  expect(point.length).toBe(97);
  expect(p384.verify(der, msg, point, { format: 'der', lowS: false })).toBe(true);
  expect(p384.verify(p384.sign(msg, ec.secretKey), msg.slice(1), point)).toBe(false);
});
