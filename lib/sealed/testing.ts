// Test attester and policy signer for tests only. Never import from application code.
import {p384} from '@noble/curves/nist.js'
import {ml_dsa65} from '@noble/post-quantum/ml-dsa.js'
import {concat, toBase64, utf8} from './bytes'
import {type Cbor, encodeCbor} from './cbor'
import {policyMessage, type SignerKeys} from './policy'

const der = (tag: number, ...parts: Uint8Array[]) => {
  const body = concat(...parts)
  const n = body.length
  const length = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]
  return concat(Uint8Array.of(tag, ...length), body)
}
const seq = (...parts: Uint8Array[]) => der(0x30, ...parts)
const oid = (...bytes: number[]) => der(0x06, Uint8Array.of(...bytes))

const ECDSA_SHA384 = seq(oid(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x03))
const P384_SPKI_ALGORITHM = seq(
  oid(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01),
  oid(0x2b, 0x81, 0x04, 0x00, 0x22),
)

const testName = (cn: string) => seq(der(0x31, seq(oid(0x55, 0x04, 0x03), der(0x0c, utf8(cn)))))

const time = (ms: number) => {
  const text = new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return ms < Date.UTC(2050, 0, 1)
    ? der(0x17, utf8(`${text.slice(2)}Z`))
    : der(0x18, utf8(`${text}Z`))
}

export const extension = (id: number[], value: Uint8Array, critical = false) =>
  seq(oid(...id), ...(critical ? [der(0x01, Uint8Array.of(0xff))] : []), der(0x04, value))

export const KEY_USAGE = {digitalSignature: 0x80, keyCertSign: 0x04, cRLSign: 0x02}

export type TestCertificate = {
  subject: string
  issuer: string
  issuerKey: Uint8Array
  publicKey: Uint8Array
  notBefore: number
  notAfter: number
  ca?: boolean
  pathLen?: number
  keyUsage?: number
  extensions?: Uint8Array[]
  spki?: Uint8Array
  highS?: boolean
}

// Returns the same signature with s replaced by n - s.
function toHighS(signature: Uint8Array, format: 'compact' | 'der') {
  const {r, s} = p384.Signature.fromBytes(signature, format)
  return new p384.Signature(r, p384.Point.Fn.ORDER - s).toBytes(format)
}

export function testCertificate(options: TestCertificate) {
  const extensions = [...(options.extensions ?? [])]
  if (options.ca !== undefined) {
    const constraints = options.ca
      ? [
          der(0x01, Uint8Array.of(0xff)),
          ...(options.pathLen === undefined ? [] : [der(0x02, Uint8Array.of(options.pathLen))]),
        ]
      : []
    extensions.unshift(extension([0x55, 0x1d, 0x13], seq(...constraints), true))
  }
  if (options.keyUsage !== undefined) {
    let unused = 0
    while (unused < 7 && !((options.keyUsage >> unused) & 1)) unused++
    const bits = der(0x03, Uint8Array.of(unused, options.keyUsage))
    extensions.push(extension([0x55, 0x1d, 0x0f], bits, true))
  }
  const tbs = seq(
    der(0xa0, der(0x02, Uint8Array.of(2))),
    der(0x02, Uint8Array.of(0x01, 0x23)),
    ECDSA_SHA384,
    testName(options.issuer),
    seq(time(options.notBefore), time(options.notAfter)),
    testName(options.subject),
    options.spki ?? seq(P384_SPKI_ALGORITHM, der(0x03, Uint8Array.of(0), options.publicKey)),
    ...(extensions.length ? [der(0xa3, seq(...extensions))] : []),
  )
  const signature = p384.sign(tbs, options.issuerKey, {format: 'der'})
  const encoded = options.highS ? toHighS(signature, 'der') : signature
  return seq(tbs, ECDSA_SHA384, der(0x03, Uint8Array.of(0), encoded))
}

export function testKeyPair() {
  const secretKey = p384.utils.randomSecretKey()
  return {secretKey, publicKey: p384.getPublicKey(secretKey, false)}
}

// Root (named as a test root) -> intermediate -> leaf, valid for one day around `now`.
export function testChain(now: number) {
  const root = testKeyPair()
  const intermediate = testKeyPair()
  const leaf = testKeyPair()
  const notBefore = now - 12 * 3600_000
  const notAfter = now + 12 * 3600_000
  const ca = KEY_USAGE.keyCertSign | KEY_USAGE.cRLSign
  const rootName = 'Pryv sealed TEST ROOT - not for production'
  return {
    rootKey: root,
    intermediateKey: intermediate,
    leafKey: leaf,
    root: testCertificate({
      subject: rootName,
      issuer: rootName,
      issuerKey: root.secretKey,
      publicKey: root.publicKey,
      notBefore,
      notAfter,
      ca: true,
      keyUsage: ca,
    }),
    intermediate: testCertificate({
      subject: 'Pryv sealed test intermediate',
      issuer: rootName,
      issuerKey: root.secretKey,
      publicKey: intermediate.publicKey,
      notBefore,
      notAfter,
      ca: true,
      pathLen: 0,
      keyUsage: ca,
    }),
    leaf: testCertificate({
      subject: 'Pryv sealed test enclave',
      issuer: 'Pryv sealed test intermediate',
      issuerKey: intermediate.secretKey,
      publicKey: leaf.publicKey,
      notBefore,
      notAfter,
      ca: false,
      keyUsage: KEY_USAGE.digitalSignature,
    }),
  }
}

export const PROTECTED_ES384 = encodeCbor(new Map([[1, -35]]))

export function signCose(
  payload: Uint8Array,
  leafSecretKey: Uint8Array,
  options: {header?: Uint8Array; highS?: boolean} = {},
) {
  const header = options.header ?? PROTECTED_ES384
  const signed = encodeCbor(['Signature1', header, new Uint8Array(0), payload])
  const signature = p384.sign(signed, leafSecretKey, {format: 'compact'})
  const encoded = options.highS ? toHighS(signature, 'compact') : signature
  return encodeCbor([header, new Map(), payload, encoded])
}

// NSM field layout and order.
export function testPayload(fields: {
  timestamp: number
  pcrs: Map<number, Uint8Array>
  certificate: Uint8Array
  cabundle: Uint8Array[]
  publicKey: Uint8Array | null
  userData: Uint8Array | null
  nonce: Uint8Array | null
}) {
  return new Map<string, Cbor>([
    ['module_id', 'i-0123456789abcdef0-enc0123456789abcdef'],
    ['digest', 'SHA384'],
    ['timestamp', fields.timestamp],
    ['pcrs', fields.pcrs],
    ['certificate', fields.certificate],
    ['cabundle', fields.cabundle],
    ['public_key', fields.publicKey],
    ['user_data', fields.userData],
    ['nonce', fields.nonce],
  ])
}

export function testSigners() {
  const mldsa = ml_dsa65.keygen()
  const ecdsa = testKeyPair()
  const keys: SignerKeys = {mldsa65: mldsa.publicKey, ecdsaP384: ecdsa.publicKey}
  const sign = (policy: unknown, omit?: 'mldsa65' | 'ecdsaP384') => {
    const bytes = utf8(JSON.stringify(policy))
    const message = policyMessage(bytes)
    return JSON.stringify({
      v: 1,
      policy: toBase64(bytes),
      mldsa65: omit === 'mldsa65' ? '' : toBase64(ml_dsa65.sign(message, mldsa.secretKey)),
      ecdsaP384:
        omit === 'ecdsaP384' ? '' : toBase64(p384.sign(message, ecdsa.secretKey, {format: 'der'})),
    })
  }
  const config = JSON.stringify({
    mldsa65: toBase64(keys.mldsa65),
    ecdsaP384: toBase64(keys.ecdsaP384),
  })
  return {keys, sign, config}
}
