// Platform-neutral helpers for pryv.sealed.v1. This directory is copied unchanged into the
// React Native app: use only relative imports, @noble/* packages, TextEncoder,
// globalThis.crypto.getRandomValues and, where present, globalThis.btoa.

export class SealedError extends Error {
  readonly reason: string
  constructor(reason: string, message = `Sealed channel rejected: ${reason}`) {
    super(message)
    this.name = 'SealedError'
    this.reason = reason
  }
}

// A check failed before any content was sent, in words for the user.
export const notVerified = (reason: string) =>
  new SealedError(
    reason,
    `The inference service could not be verified (${reason}). Nothing was sent to it.`,
  )

// The sealed request may have reached the enclave and run, so its outcome is unknown: callers
// check the job or request status instead of resending. `status` and `plaintextCode` describe an
// unauthenticated plaintext reply, if there was one.
export class SealedOutcomeUnknownError extends Error {
  readonly status?: number
  readonly plaintextCode?: string
  constructor(
    message = 'The sealed request may have reached the enclave. Its outcome is unknown.',
    details: {status?: number; plaintextCode?: string; cause?: unknown} = {},
  ) {
    super(message)
    this.name = 'SealedOutcomeUnknownError'
    this.status = details.status
    this.plaintextCode = details.plaintextCode
    if (details.cause !== undefined) this.cause = details.cause
  }
}

// A sealed (authenticated) 409 SEALED_REPLAY: the enclave already received this ciphertext.
export class SealedReplayError extends SealedOutcomeUnknownError {
  readonly code = 'SEALED_REPLAY'
  constructor() {
    super('The enclave already received this request. Its outcome is unknown.')
    this.name = 'SealedReplayError'
  }
}

export function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new SealedError(reason)
}

export function randomBytes(length: number) {
  const out = new Uint8Array(length)
  globalThis.crypto.getRandomValues(out)
  return out
}

export function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

export function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

// Big-endian. Values are limited to Number.MAX_SAFE_INTEGER.
export function uint(value: number, bytes: 1 | 2 | 4 | 8 | 12) {
  check(
    Number.isSafeInteger(value) && value >= 0 && (bytes > 6 || value < 2 ** (8 * bytes)),
    'integer',
  )
  const out = new Uint8Array(bytes)
  for (let i = bytes - 1, rest = value; i >= 0; i--, rest = Math.floor(rest / 256)) {
    out[i] = rest % 256
  }
  return out
}

export function readUint(data: Uint8Array, offset: number, bytes: 1 | 2 | 4 | 8) {
  check(offset + bytes <= data.length, 'truncated')
  let value = 0
  for (let i = 0; i < bytes; i++) value = value * 256 + data[offset + i]
  check(Number.isSafeInteger(value), 'integer')
  return value
}

export const utf8 = (text: string) => new TextEncoder().encode(text)

// Strict: rejects overlong forms, surrogates, code points above U+10FFFF and truncation.
export function decodeUtf8(data: Uint8Array) {
  let out = ''
  for (let i = 0; i < data.length; ) {
    const lead = data[i++]
    let code = lead
    let extra = 0
    let min = 0
    if (lead >= 0xf0 && lead <= 0xf4) [code, extra, min] = [lead & 0x07, 3, 0x10000]
    else if (lead >= 0xe0 && lead <= 0xef) [code, extra, min] = [lead & 0x0f, 2, 0x800]
    else if (lead >= 0xc2 && lead <= 0xdf) [code, extra, min] = [lead & 0x1f, 1, 0x80]
    else check(lead < 0x80, 'utf-8')
    for (; extra > 0; extra--) {
      const next = data[i++]
      check(next !== undefined && (next & 0xc0) === 0x80, 'utf-8')
      code = (code << 6) | (next & 0x3f)
    }
    check(code >= min && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff), 'utf-8')
    out += String.fromCodePoint(code)
  }
  return out
}

export function toHex(data: Uint8Array) {
  let out = ''
  for (const byte of data) out += byte.toString(16).padStart(2, '0')
  return out
}

// Lowercase only, as every hex value in the protocol is lowercase.
export function fromHex(hex: string) {
  check(typeof hex === 'string' && /^(?:[0-9a-f]{2})*$/.test(hex), 'hex')
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16)
  return out
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
// A multiple of 3, so encoded chunks concatenate to the encoding of the whole input.
const BASE64_CHUNK = 3 * 8192

// Standard alphabet with padding. A native btoa (browsers, Node, Hermes) encodes large inputs
// quickly in bounded chunks; without one, the table encoder does it.
export function toBase64(data: Uint8Array) {
  const btoa = (globalThis as {btoa?: (binary: string) => string}).btoa
  if (typeof btoa !== 'function') return encodeBase64(data)
  const parts: string[] = []
  for (let i = 0; i < data.length; i += BASE64_CHUNK) {
    const chunk = data.subarray(i, i + BASE64_CHUNK)
    parts.push(btoa(String.fromCharCode.apply(null, chunk as unknown as number[])))
  }
  return parts.join('')
}

function encodeBase64(data: Uint8Array) {
  let out = ''
  for (let i = 0; i < data.length; i += 3) {
    const n = (data[i] << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0)
    out += BASE64[n >> 18] + BASE64[(n >> 12) & 63]
    out += i + 1 < data.length ? BASE64[(n >> 6) & 63] : '='
    out += i + 2 < data.length ? BASE64[n & 63] : '='
  }
  return out
}

// Standard alphabet with padding. Rejects whitespace and non-canonical trailing bits.
export function fromBase64(text: string) {
  check(
    typeof text === 'string' &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text),
    'base64',
  )
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  const out = new Uint8Array((text.length / 4) * 3 - pad)
  for (let i = 0, o = 0; i < text.length; i += 4) {
    const n =
      (BASE64.indexOf(text[i]) << 18) |
      (BASE64.indexOf(text[i + 1]) << 12) |
      (Math.max(BASE64.indexOf(text[i + 2]), 0) << 6) |
      Math.max(BASE64.indexOf(text[i + 3]), 0)
    out[o++] = n >> 16
    if (o < out.length) out[o++] = (n >> 8) & 255
    if (o < out.length) out[o++] = n & 255
  }
  check(toBase64(out) === text, 'base64')
  return out
}
