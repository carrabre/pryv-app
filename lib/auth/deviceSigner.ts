import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';
import { deleteSecret, loadSecret, saveSecret } from './secretStore';

// The key this installation signs requests with. It never leaves the device: the Clerk session token
// lists its address (lib/auth/clerkAccount.ts), so a copied token alone authorizes nothing.
const KEY = 'deviceSigner';

export type DeviceSigner = { address: string; sign: (message: string) => string };

export function signerFromPrivateKey(privateKey: Uint8Array): DeviceSigner {
  const publicKey = secp256k1.getPublicKey(privateKey, false);
  return {
    address: `0x${bytesToHex(keccak_256(publicKey.slice(1)).slice(-20))}`,
    // EIP-191 personal_sign: 0x || r || s || v
    sign(message) {
      const body = utf8ToBytes(message);
      const digest = keccak_256(concatBytes(utf8ToBytes(`\x19Ethereum Signed Message:\n${body.length}`), body));
      const signature = secp256k1.sign(digest, privateKey, { prehash: false, format: 'recovered' });
      return `0x${bytesToHex(signature.slice(1))}${(27 + signature[0]).toString(16)}`;
    },
  };
}

let loading: Promise<DeviceSigner> | null = null;

export function loadDeviceSigner(): Promise<DeviceSigner> {
  loading ??= (async () => {
    const stored = await loadSecret(KEY);
    const key = stored ? hexToBytes(stored) : secp256k1.utils.randomSecretKey();
    if (!stored) await saveSecret(KEY, bytesToHex(key));
    return signerFromPrivateKey(key);
  })().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

export async function forgetDeviceSigner() {
  loading = null;
  await deleteSecret(KEY);
}
