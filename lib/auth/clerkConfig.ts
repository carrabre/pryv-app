import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

/** The Clerk instance URL, which is also its token issuer, from `pk_test_<base64 of "host$">`. */
export function issuerFromPublishableKey(publishableKey: string) {
  const encoded = /^pk_(?:test|live)_([A-Za-z0-9+/]+)=*$/.exec(publishableKey.trim())?.[1];
  // Clerk leaves out the base64 padding, which Hermes may require.
  const host = encoded ? atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')) : '';
  if (!/^[a-z0-9.-]+\$$/i.test(host)) throw new Error('EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY is not a Clerk publishable key.');
  return `https://${host.slice(0, -1)}`;
}

/** The address-shaped account identifier. Must match account_address in pryv-tee clerk_auth.py. */
export function clerkAccountAddress(issuer: string, userId: string) {
  return `0x${bytesToHex(sha256(utf8ToBytes(`pryv-clerk-account-v1|${issuer}|${userId}`))).slice(0, 40)}`;
}
