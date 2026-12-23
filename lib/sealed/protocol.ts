import {chacha20poly1305} from '@noble/ciphers/chacha.js'
import {expand, extract} from '@noble/hashes/hkdf.js'
import {sha256} from '@noble/hashes/sha2.js'
import {
  check,
  concat,
  decodeUtf8,
  equal,
  readUint,
  SealedError,
  toBase64,
  toHex,
  uint,
  utf8,
} from './bytes'
import {setupBaseR, setupBaseS, XWING} from './hpke'
import {verifyNitroDocument} from './nitro'
import type {ReleasePolicy} from './policy'

// pryv.sealed.v1, docs/SEALED_INFERENCE.md.
const SUITE = concat(uint(0x647a, 2), uint(0x0001, 2), uint(0x0003, 2))
const KC_MAGIC = utf8('PSK1')
const REQUEST_MAGIC = utf8('PSR1')
const REQUEST_INFO = utf8('pryv.sealed.v1 request\0')
const RESPONSE_LABEL = utf8('pryv.sealed.v1 response')
const KC_LENGTH = 1242
const ENC_LENGTH = 1120
const DAY_MS = 24 * 60 * 60 * 1000
const REQUEST_BLOCK = 4096
const FRAME_BLOCK = 1024
// Body bytes per response frame: u32 prefix + data fills at most 65536 plaintext bytes.
export const MAX_FRAME = 65532

// u32 len(data) || data || zero bytes, to the smallest multiple of `block`.
export function pad(data: Uint8Array, block: number) {
  const padded = new Uint8Array(Math.ceil((data.length + 4) / block) * block)
  padded.set(uint(data.length, 4))
  padded.set(data, 4)
  return padded
}

// Rejects a length that is not a multiple of `block`, a prefix beyond the bytes that follow it
// and non-zero padding.
export function unpad(padded: Uint8Array, block: number, reason: string) {
  check(padded.length >= block && padded.length % block === 0, reason)
  const length = readUint(padded, 0, 4)
  check(length <= padded.length - 4, reason)
  check(
    padded.subarray(4 + length).every((byte) => byte === 0),
    reason,
  )
  return padded.subarray(4, 4 + length)
}

export type KeyConfig = {
  publicKey: Uint8Array
  notBeforeMs: number
  notAfterMs: number
  digest: Uint8Array
  keyId: Uint8Array
}

export function encodeKeyConfig(publicKey: Uint8Array, notBeforeMs: number, notAfterMs: number) {
  check(publicKey.length === 1216, 'key config')
  return concat(KC_MAGIC, SUITE, uint(notBeforeMs, 8), uint(notAfterMs, 8), publicKey)
}

// Structure, suite and the 7-day lifetime limit. The window at `now` is checked separately.
export function parseKeyConfig(kc: Uint8Array): KeyConfig {
  check(kc.length === KC_LENGTH && equal(kc.subarray(0, 10), concat(KC_MAGIC, SUITE)), 'key config')
  const notBeforeMs = readUint(kc, 10, 8)
  const notAfterMs = readUint(kc, 18, 8)
  check(notAfterMs > notBeforeMs && notAfterMs - notBeforeMs <= 7 * DAY_MS, 'key lifetime')
  const digest = sha256(kc)
  return {publicKey: kc.slice(26), notBeforeMs, notAfterMs, digest, keyId: digest.slice(0, 8)}
}

export type SealedKey = KeyConfig & {epoch: string; verifiedAt: number; reuseUntil: number}

// Spec steps 1-8. `nonce` is the client's 32 request bytes. `policy` comes from selectPolicy.
export function verifySealedKey(args: {
  attestation: Uint8Array
  keyConfig: Uint8Array
  nonce: Uint8Array
  policy: ReleasePolicy
  root: Uint8Array
  now: number
}): SealedKey {
  const {now, policy} = args
  // Steps 1-4, with the step 5 timestamp window checked before the certificates.
  const evidence = verifyNitroDocument(args.attestation, args.root, now)
  // Step 5.
  check(args.nonce.length === 32 && evidence.nonce && equal(evidence.nonce, args.nonce), 'nonce')
  // Step 6.
  const kc = parseKeyConfig(args.keyConfig)
  check(evidence.publicKey && equal(evidence.publicKey, kc.digest), 'public_key')
  check(now >= kc.notBeforeMs - 60_000 && now < kc.notAfterMs, 'key window')
  // A malformed key (FIPS 203 7.2, RFC 9180 7.1.4) fails here, before a request counts as sent.
  try {
    XWING.encap(kc.publicKey)
  } catch {
    throw new SealedError('key config')
  }
  // Step 7.
  const userData = evidence.userData
  const match =
    userData?.length === 47 &&
    /^pryv\.sealed\.v1:([0-9a-f]{32})$/.exec(String.fromCharCode(...userData))
  check(match, 'user_data')
  const epoch = match[1]
  // Step 8.
  const pcr = (index: number) => {
    const value = evidence.pcrs.get(index)
    check(
      value?.some((byte) => byte !== 0),
      'pcrs',
    )
    return toHex(value as Uint8Array)
  }
  const [pcr0, pcr1, pcr2, pcr8] = [0, 1, 2, 8].map(pcr)
  check(policy.expiresAt > now, 'policy expired')
  const release = policy.releases.find(
    (item) =>
      item.epoch === epoch &&
      item.notAfter > now &&
      item.pcr0 === pcr0 &&
      item.pcr1 === pcr1 &&
      item.pcr2 === pcr2 &&
      item.pcr8 === pcr8,
  )
  check(release, 'release')
  // Reuse for at most 10 minutes, and never past the key, policy or release expiry.
  const reuseUntil = Math.min(now + 600_000, kc.notAfterMs, policy.expiresAt, release.notAfter)
  return {...kc, epoch, verifiedAt: now, reuseUntil}
}

// A clock set back to before the check ends the reuse too.
export const isReusable = (key: SealedKey | null, now: number): key is SealedKey =>
  key !== null && now >= key.verifiedAt && now < key.reuseUntil

export type InnerRequest = {
  rid: string
  ts: number
  method: string
  path: string
  query: string
  headers: Array<[string, string]>
  body: Uint8Array
}

export function encodeInnerRequest(request: InnerRequest) {
  const {rid, ts, method, path, query, headers, body} = request
  return utf8(JSON.stringify({v: 1, rid, ts, method, path, query, headers, body: toBase64(body)}))
}

export type ResponseKey = {enc: Uint8Array; secret: Uint8Array}

const requestHeader = (keyId: Uint8Array) => concat(REQUEST_MAGIC, keyId, SUITE)

// body = hdr || enc || ctx.Seal("", pt), pt = inner padded to a multiple of 4096. `randomness`
// (64 bytes) is for test vectors only. Sealing the same `inner` again (a retry after 412) keeps
// its rid and ts.
export function sealRequest(
  key: Pick<KeyConfig, 'publicKey' | 'keyId'>,
  inner: Uint8Array,
  randomness?: Uint8Array,
) {
  const header = requestHeader(key.keyId)
  const {enc, ctx, sharedSecret} = setupBaseS(
    XWING,
    key.publicKey,
    concat(REQUEST_INFO, header),
    randomness,
  )
  const body = concat(header, enc, ctx.seal(new Uint8Array(0), pad(inner, REQUEST_BLOCK)))
  const responseKey: ResponseKey = {enc, secret: ctx.export(RESPONSE_LABEL, 32)}
  return {body, responseKey, sharedSecret}
}

// Enclave side, for tests and the shared vectors.
export function openRequest(body: Uint8Array, seed: Uint8Array, keyId: Uint8Array) {
  const header = body.subarray(0, 18)
  check(body.length >= 18 + ENC_LENGTH + 16 && equal(header, requestHeader(keyId)), 'request')
  const enc = body.slice(18, 18 + ENC_LENGTH)
  const ctx = setupBaseR(XWING, enc, seed, concat(REQUEST_INFO, header))
  const pt = ctx.open(new Uint8Array(0), body.subarray(18 + ENC_LENGTH))
  const inner = unpad(pt, REQUEST_BLOCK, 'request padding')
  const responseKey: ResponseKey = {enc, secret: ctx.export(RESPONSE_LABEL, 32)}
  return {inner, responseKey}
}

function frameCipher(key: ResponseKey, responseNonce: Uint8Array) {
  const prk = extract(sha256, key.secret, concat(key.enc, responseNonce))
  const aeadKey = expand(sha256, prk, utf8('key'), 32)
  const aeadNonce = expand(sha256, prk, utf8('nonce'), 12)
  return (index: number, flag: number) =>
    chacha20poly1305(
      aeadKey,
      uint(index, 12).map((byte, i) => byte ^ aeadNonce[i]),
      Uint8Array.of(flag),
    )
}

// Enclave side, for tests and the shared vectors. frames[0] is the head data, then the body
// data; each is padded to a multiple of 1024.
export function sealResponse(key: ResponseKey, responseNonce: Uint8Array, frames: Uint8Array[]) {
  check(responseNonce.length === 32 && frames.length >= 2, 'response')
  const cipher = frameCipher(key, responseNonce)
  const encrypted = frames.map((data, i) => {
    check(data.length <= MAX_FRAME, 'frame length')
    const flag = i === frames.length - 1 ? 1 : 0
    const ciphertext = cipher(i, flag).encrypt(pad(data, FRAME_BLOCK))
    return concat(Uint8Array.of(flag), uint(ciphertext.length, 4), ciphertext)
  })
  return concat(responseNonce, ...encrypted)
}

// Incremental response decoder. push() returns the frame data completed by the chunk, in order;
// frame 0 is the head. Rejects bad flags, frame lengths that are not 1024k + 16 up to 65552, failed
// authentication, bad padding, a final head and bytes after the final frame. end() rejects a
// truncated stream.
export class ResponseDecoder {
  done = false
  private buffer = new Uint8Array(0)
  private cipher: ReturnType<typeof frameCipher> | null = null
  private index = 0
  private readonly key: ResponseKey
  constructor(key: ResponseKey) {
    this.key = key
  }

  push(chunk: Uint8Array) {
    check(!this.done || chunk.length === 0, 'trailing bytes')
    let data = concat(this.buffer, chunk)
    const plaintexts: Uint8Array[] = []
    if (!this.cipher) {
      if (data.length < 32) {
        this.buffer = data
        return plaintexts
      }
      this.cipher = frameCipher(this.key, data.subarray(0, 32))
      data = data.subarray(32)
    }
    while (!this.done && data.length >= 5) {
      const flag = data[0]
      const length = readUint(data, 1, 4)
      check(flag <= 1, 'frame flag')
      check(flag === 0 || this.index > 0, 'final head')
      check(
        length >= FRAME_BLOCK + 16 && length <= 65536 + 16 && (length - 16) % FRAME_BLOCK === 0,
        'frame length',
      )
      if (data.length < 5 + length) break
      let pt: Uint8Array
      try {
        pt = this.cipher(this.index, flag).decrypt(data.subarray(5, 5 + length))
      } catch {
        throw new SealedError('frame authentication')
      }
      plaintexts.push(unpad(pt, FRAME_BLOCK, 'frame padding'))
      this.index++
      this.done = flag === 1
      data = data.subarray(5 + length)
    }
    check(!this.done || data.length === 0, 'trailing bytes')
    this.buffer = data.slice()
    return plaintexts
  }

  end() {
    check(this.done, 'truncated')
  }
}

// The `code` of a JSON error body, or undefined.
export function errorCode(body: Uint8Array): unknown {
  try {
    return (JSON.parse(decodeUtf8(body)) as {code?: unknown} | null)?.code
  } catch {
    return undefined
  }
}

// A sealed 409 SEALED_REPLAY (see SealedReplayError). Callers act on it only inside a sealed
// response: a plaintext code is unauthenticated.
export const isSealedReplay = (status: number, body: Uint8Array) =>
  status === 409 && errorCode(body) === 'SEALED_REPLAY'

// A plaintext 412 SEALED_UNKNOWN_KEY: the enclave does not hold this key (rotated, or another
// instance). The client attests again, once.
export const isUnknownKey = (status: number, body: Uint8Array) =>
  status === 412 && errorCode(body) === 'SEALED_UNKNOWN_KEY'

export type ResponseHead = {status: number; headers: Array<[string, string]>}

export function parseResponseHead(frame: Uint8Array): ResponseHead {
  let head: unknown
  try {
    head = JSON.parse(decodeUtf8(frame))
  } catch {
    throw new SealedError('head')
  }
  check(head !== null && typeof head === 'object' && !Array.isArray(head), 'head')
  const {v, status, headers} = head as Record<string, unknown>
  check(Object.keys(head).sort().join() === 'headers,status,v' && v === 1, 'head')
  check(Number.isInteger(status) && Number(status) >= 200 && Number(status) <= 599, 'head')
  check(
    Array.isArray(headers) &&
      headers.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          typeof pair[0] === 'string' &&
          /^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(pair[0]) &&
          typeof pair[1] === 'string' &&
          !/[\r\n\0]/.test(pair[1]),
      ),
    'head',
  )
  return {status: status as number, headers: headers as Array<[string, string]>}
}

// Reads up to the head, then streams decrypted body bytes. The body iterator throws on any
// protocol violation, including truncation and trailing bytes, and cancels `chunks` when the
// consumer stops early.
export async function openResponse(key: ResponseKey, chunks: AsyncIterable<Uint8Array>) {
  const decoder = new ResponseDecoder(key)
  const source = chunks[Symbol.asyncIterator]()
  let frames: Uint8Array[] = []
  let head: ResponseHead
  try {
    while (frames.length === 0) {
      const next = await source.next()
      if (next.done) decoder.end()
      frames = decoder.push(next.value ?? new Uint8Array(0))
    }
    head = parseResponseHead(frames[0])
  } catch (error) {
    await source.return?.()
    throw error
  }
  async function* body() {
    try {
      for (const frame of frames.slice(1)) if (frame.length) yield frame
      while (true) {
        const next = await source.next()
        if (next.done) break
        for (const frame of decoder.push(next.value)) if (frame.length) yield frame
      }
      decoder.end()
    } finally {
      await source.return?.()
    }
  }
  return {...head, body: body()}
}
