import {chacha20poly1305} from '@noble/ciphers/chacha.js'
import {expand, extract} from '@noble/hashes/hkdf.js'
import {sha256} from '@noble/hashes/sha2.js'
import {ml_kem768_x25519} from '@noble/post-quantum/hybrid.js'
import {check, concat, randomBytes, uint, utf8} from './bytes'

// RFC 9180 mode_base with KDF HKDF-SHA256 (0x0001) and AEAD ChaCha20-Poly1305 (0x0003): Nk = 32,
// Nn = 12, Nh = 32. The KEM is a parameter so tests can check RFC 9180's DHKEM(X25519) vectors.
export type Kem = {
  id: number
  encap(publicKey: Uint8Array, randomness?: Uint8Array): {sharedSecret: Uint8Array; enc: Uint8Array}
  decap(enc: Uint8Array, secretKey: Uint8Array): Uint8Array
}

// X-Wing used directly as the HPKE KEM (no DHKEM ExtractAndExpand). Secret key: 32-byte seed.
// Randomness: ML-KEM coins [0:32] || X25519 ephemeral secret [32:64].
export const XWING: Kem = {
  id: 0x647a,
  encap(publicKey, randomness = randomBytes(64)) {
    check(publicKey.length === 1216 && randomness.length === 64, 'x-wing')
    const {sharedSecret, cipherText} = ml_kem768_x25519.encapsulate(publicKey, randomness.slice())
    return {sharedSecret, enc: cipherText}
  },
  decap(enc, seed) {
    check(enc.length === 1120 && seed.length === 32, 'x-wing')
    return ml_kem768_x25519.decapsulate(enc, seed)
  },
}

const VERSION = utf8('HPKE-v1')
const EMPTY = new Uint8Array(0)

export const suiteId = (kemId: number) =>
  concat(utf8('HPKE'), uint(kemId, 2), uint(0x0001, 2), uint(0x0003, 2))

export const labeledExtract = (
  suite: Uint8Array,
  salt: Uint8Array,
  label: string,
  ikm: Uint8Array,
) => extract(sha256, concat(VERSION, suite, utf8(label), ikm), salt)

export const labeledExpand = (
  suite: Uint8Array,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  length: number,
) => expand(sha256, prk, concat(uint(length, 2), VERSION, suite, utf8(label), info), length)

export function keySchedule(kemId: number, sharedSecret: Uint8Array, info: Uint8Array) {
  const suite = suiteId(kemId)
  const context = concat(
    Uint8Array.of(0),
    labeledExtract(suite, EMPTY, 'psk_id_hash', EMPTY),
    labeledExtract(suite, EMPTY, 'info_hash', info),
  )
  const secret = labeledExtract(suite, sharedSecret, 'secret', EMPTY)
  return {
    context,
    secret,
    key: labeledExpand(suite, secret, 'key', context, 32),
    baseNonce: labeledExpand(suite, secret, 'base_nonce', context, 12),
    exporterSecret: labeledExpand(suite, secret, 'exp', context, 32),
  }
}

export type Context = {
  seal(aad: Uint8Array, plaintext: Uint8Array): Uint8Array
  open(aad: Uint8Array, ciphertext: Uint8Array): Uint8Array
  export(exporterContext: Uint8Array, length: number): Uint8Array
}

function context(kemId: number, sharedSecret: Uint8Array, info: Uint8Array): Context {
  const {key, baseNonce, exporterSecret} = keySchedule(kemId, sharedSecret, info)
  let sequence = 0
  const aead = (aad: Uint8Array) => {
    const nonce = uint(sequence, 12).map((byte, i) => byte ^ baseNonce[i])
    return chacha20poly1305(key, nonce, aad)
  }
  return {
    seal(aad, plaintext) {
      const ciphertext = aead(aad).encrypt(plaintext)
      sequence++
      return ciphertext
    },
    open(aad, ciphertext) {
      const plaintext = aead(aad).decrypt(ciphertext)
      sequence++
      return plaintext
    },
    export: (exporterContext, length) =>
      labeledExpand(suiteId(kemId), exporterSecret, 'sec', exporterContext, length),
  }
}

export function setupBaseS(
  kem: Kem,
  publicKey: Uint8Array,
  info: Uint8Array,
  randomness?: Uint8Array,
) {
  const {sharedSecret, enc} = kem.encap(publicKey, randomness)
  return {enc, sharedSecret, ctx: context(kem.id, sharedSecret, info)}
}

export function setupBaseR(kem: Kem, enc: Uint8Array, secretKey: Uint8Array, info: Uint8Array) {
  return context(kem.id, kem.decap(enc, secretKey), info)
}
