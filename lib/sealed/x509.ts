import {p384} from '@noble/curves/nist.js'
import {check, equal, fromHex, toHex} from './bytes'

// ECDSA P-384 with SHA-384. Low-S is not enforced: AWS NSM signatures are not normalized.
export function verifyP384(
  signature: Uint8Array,
  message: Uint8Array,
  publicKey: Uint8Array,
  format: 'compact' | 'der',
) {
  try {
    return p384.verify(signature, message, publicKey, {prehash: true, lowS: false, format})
  } catch {
    return false
  }
}

// Strict DER reader: single-byte tags, definite minimal lengths, exact bounds.
class Der {
  private offset = 0
  private readonly data: Uint8Array
  constructor(data: Uint8Array) {
    this.data = data
  }
  next(tag: number) {
    const {data} = this
    const start = this.offset
    check(start + 2 <= data.length && data[start] === tag, 'certificate')
    let length = data[start + 1]
    let body = start + 2
    if (length > 0x7f) {
      const count = length - 0x80
      check(count >= 1 && count <= 2 && body + count <= data.length, 'certificate')
      length = count === 1 ? data[body] : data[body] * 256 + data[body + 1]
      check(length >= (count === 1 ? 0x80 : 0x100), 'certificate')
      body += count
    }
    check(body + length <= data.length, 'certificate')
    this.offset = body + length
    return {value: data.subarray(body, this.offset), der: data.subarray(start, this.offset)}
  }
  inner(tag: number) {
    return new Der(this.next(tag).value)
  }
  peek(tag: number) {
    return this.offset < this.data.length && this.data[this.offset] === tag
  }
  end() {
    return this.offset === this.data.length
  }
  done() {
    check(this.end(), 'certificate')
  }
}

// AlgorithmIdentifier ecdsa-with-SHA384 (1.2.840.10045.4.3.3), parameters absent.
const ECDSA_SHA384 = fromHex('300a06082a8648ce3d040303')
// AlgorithmIdentifier id-ecPublicKey (1.2.840.10045.2.1) with secp384r1 (1.3.132.0.34).
const EC_P384 = fromHex('301006072a8648ce3d020106052b81040022')
const BASIC_CONSTRAINTS = fromHex('551d13')
const KEY_USAGE = fromHex('551d0f')
const DIGITAL_SIGNATURE = 0x80
const KEY_CERT_SIGN = 0x04

function boolean(der: Der) {
  const {value} = der.next(0x01)
  // DER: TRUE is 0xff and a DEFAULT FALSE value is omitted.
  check(value.length === 1 && value[0] === 0xff, 'certificate')
  return true
}

// UTCTime through 2049 and GeneralizedTime from 2050 (RFC 5280 4.1.2.5), whole seconds, Z.
function time(der: Der) {
  const utc = der.peek(0x17)
  const text = String.fromCharCode(...der.next(utc ? 0x17 : 0x18).value)
  const match = (utc ? /^(\d{2})(\d{10})Z$/ : /^(\d{4})(\d{10})Z$/).exec(text)
  check(match, 'certificate')
  const year = utc ? Number(match[1]) + (Number(match[1]) < 50 ? 2000 : 1900) : Number(match[1])
  check(utc || year >= 2050, 'certificate')
  const [month, day, hour, minute, second] = (match[2].match(/\d{2}/g) ?? []).map(Number)
  const ms = Date.UTC(year, month - 1, day, hour, minute, second)
  const date = new Date(ms)
  check(
    date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day &&
      hour < 24 &&
      minute < 60 &&
      second < 60,
    'certificate',
  )
  return ms
}

export type Certificate = {
  tbs: Uint8Array
  signature: Uint8Array
  issuer: Uint8Array
  subject: Uint8Array
  notBefore: number
  notAfter: number
  publicKey: Uint8Array
  ca: boolean
  pathLen?: number
  keyUsage?: number
}

// X.509 v3 subset: ecdsa-with-SHA384 signatures and P-384 keys only. Unique identifiers,
// duplicate extensions and unknown critical extensions are rejected.
export function parseCertificate(der: Uint8Array): Certificate {
  check(der.length > 0 && der.length <= 1024, 'certificate')
  const outer = new Der(der)
  const certificate = outer.inner(0x30)
  outer.done()
  const tbs = certificate.next(0x30)
  check(equal(certificate.next(0x30).der, ECDSA_SHA384), 'certificate')
  const signature = certificate.next(0x03).value
  certificate.done()
  check(signature.length > 1 && signature[0] === 0, 'certificate')

  const fields = new Der(tbs.value)
  const version = fields.inner(0xa0)
  check(equal(version.next(0x02).value, Uint8Array.of(2)), 'certificate')
  version.done()
  fields.next(0x02)
  check(equal(fields.next(0x30).der, ECDSA_SHA384), 'certificate')
  const issuer = fields.next(0x30).der
  const validity = fields.inner(0x30)
  const notBefore = time(validity)
  const notAfter = time(validity)
  validity.done()
  const subject = fields.next(0x30).der
  const spki = fields.inner(0x30)
  check(equal(spki.next(0x30).der, EC_P384), 'certificate')
  const key = spki.next(0x03).value
  spki.done()
  check(key.length === 98 && key[0] === 0 && key[1] === 0x04, 'certificate')

  const parsed: Certificate = {
    tbs: tbs.der,
    signature: signature.subarray(1),
    issuer,
    subject,
    notBefore,
    notAfter,
    publicKey: key.subarray(1),
    ca: false,
  }
  if (fields.peek(0xa3)) {
    const wrapper = fields.inner(0xa3)
    const extensions = wrapper.inner(0x30)
    wrapper.done()
    check(!extensions.end(), 'certificate')
    const seen: Uint8Array[] = []
    while (!extensions.end()) {
      const extension = extensions.inner(0x30)
      const id = extension.next(0x06).value
      check(!seen.some((other) => equal(other, id)), 'certificate')
      seen.push(id)
      const critical = extension.peek(0x01) && boolean(extension)
      const value = new Der(extension.next(0x04).value)
      extension.done()
      if (equal(id, BASIC_CONSTRAINTS)) {
        const constraints = value.inner(0x30)
        value.done()
        parsed.ca = constraints.peek(0x01) && boolean(constraints)
        if (constraints.peek(0x02)) {
          const pathLen = constraints.next(0x02).value
          check(parsed.ca && pathLen.length === 1 && pathLen[0] < 0x80, 'certificate')
          parsed.pathLen = pathLen[0]
        }
        constraints.done()
      } else if (equal(id, KEY_USAGE)) {
        const bits = value.next(0x03).value
        value.done()
        check(bits.length >= 2 && bits.length <= 3 && bits[0] < 8, 'certificate')
        check((bits[bits.length - 1] & ((1 << bits[0]) - 1)) === 0, 'certificate')
        parsed.keyUsage = bits[1]
      } else {
        check(!critical, 'certificate')
      }
    }
  }
  fields.done()
  return parsed
}

// Spec step 3: cabundle[0] is the pinned root byte for byte, then root -> cabundle[1..] ->
// leaf. Returns the leaf's uncompressed P-384 public key.
export function verifyCertificatePath(
  root: Uint8Array,
  cabundle: Uint8Array[],
  leaf: Uint8Array,
  now: number,
) {
  check(cabundle.length >= 1 && cabundle.length <= 8, 'cabundle')
  check(equal(cabundle[0], root), 'root')
  // RFC 5280 6.1: a certificate appears only once in a path.
  check(new Set([...cabundle, leaf].map(toHex)).size === cabundle.length + 1, 'cabundle')
  const chain = [...cabundle, leaf].map(parseCertificate)
  chain.forEach((certificate, i) => {
    check(now >= certificate.notBefore && now <= certificate.notAfter, 'validity')
    if (i === 0) return
    const issuer = chain[i - 1]
    check(equal(certificate.issuer, issuer.subject), 'issuer name')
    check(issuer.ca && (issuer.keyUsage ?? 0) & KEY_CERT_SIGN, 'issuer constraints')
    check(issuer.pathLen === undefined || chain.length - 1 - i <= issuer.pathLen, 'path length')
    check(
      verifyP384(certificate.signature, certificate.tbs, issuer.publicKey, 'der'),
      'certificate signature',
    )
  })
  const end = chain[chain.length - 1]
  // RFC 5280 4.2.1.3: only the key of a CA carries keyCertSign.
  const usage = end.keyUsage ?? 0
  check(!end.ca && usage & DIGITAL_SIGNATURE && !(usage & KEY_CERT_SIGN), 'leaf constraints')
  return end.publicKey
}
