// Evidence and answers that a client must refuse, and the forms it must accept. For tests only.
// Written from docs/SEALED_INFERENCE.md, AWS's description of the attestation document, RFC 5280,
// 8949, 9052 and 9180, apart from the code under test: this file builds every byte itself and must
// not import from this directory. Curves, hashes and ciphers come from OpenSSL (node:crypto). Only
// ML-DSA and ML-KEM come from @noble, because Node 22, which tests the mobile app, has neither.
// Copied unchanged into the mobile app, like the rest of lib/sealed.
import {
  createCipheriv,
  createHash,
  createHmac,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto'
import {ml_kem768_x25519} from '@noble/post-quantum/hybrid.js'
import {ml_dsa65} from '@noble/post-quantum/ml-dsa.js'

type Bytes = Uint8Array
const cat = (...parts: Array<Bytes | number[]>): Bytes =>
  Uint8Array.from(Buffer.concat(parts.map((part) => Buffer.from(part as Bytes))))
const hex = (text: string): Bytes => Uint8Array.from(Buffer.from(text, 'hex'))
const ascii = (text: string): Bytes => Uint8Array.from(Buffer.from(text, 'utf8'))
const b64 = (data: Bytes) => Buffer.from(data).toString('base64')
const random = (size: number): Bytes => Uint8Array.from(randomBytes(size))
const zeros = (size: number): Bytes => new Uint8Array(size)
const hash = (name: string, data: Bytes): Bytes =>
  Uint8Array.from(createHash(name).update(data).digest())
const flip = (data: Bytes, at: number): Bytes => data.map((byte, i) => (i === at ? byte ^ 1 : byte))
const big = (value: number, size: number): Bytes => {
  const out = new DataView(new ArrayBuffer(16))
  out.setBigUint64(8, BigInt(value))
  return new Uint8Array(out.buffer).slice(16 - size)
}

// CBOR (RFC 8949). `size` forces a length or number of that many bytes, the shortest or not.
const head = (major: number, n: number, size?: number) => {
  const width = size ?? (n < 24 ? 0 : n < 256 ? 1 : n < 65536 ? 2 : n < 2 ** 32 ? 4 : 8)
  if (width === 0) return Uint8Array.of((major << 5) | n)
  return cat([(major << 5) | (24 + Math.log2(width))], big(n, width))
}
const int = (n: number, size?: number) => head(0, n, size)
const bytes = (data: Bytes, size?: number) => cat(head(2, data.length, size), data)
const text = (value: string, size?: number) => cat(head(3, value.length, size), ascii(value))
const array = (items: Bytes[]) => cat(head(4, items.length), ...items)
type Field = [key: Bytes, value: Bytes]
const map = (fields: Field[], size?: number) => cat(head(5, fields.length, size), ...fields.flat())
const open = (major: number, ...items: Bytes[]) => cat([(major << 5) | 31], ...items, [0xff])
const NULL = hex('f6')

// DER and X.509 (RFC 5280)
const der = (tag: number, ...parts: Bytes[]): Bytes => {
  const body = cat(...parts)
  const n = body.length
  return cat([tag], n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255], body)
}
const seq = (...parts: Bytes[]) => der(0x30, ...parts)
const oid = (value: string) => der(0x06, hex(value))
const bits = (data: Bytes, unused = 0) => der(0x03, Uint8Array.of(unused), data)
const time = (value: string) => der(0x17, ascii(value))
const utc = (ms: number) => time(`${new Date(ms).toISOString().replace(/\D/g, '').slice(2, 14)}Z`)
const name = (common: string, tag = 0x0c) =>
  seq(
    der(0x31, seq(oid('55040a'), der(tag, ascii('Test')))),
    der(0x31, seq(oid('550403'), der(tag, ascii(common)))),
  )
const extension = (id: string, critical: number | null, value: Bytes) =>
  seq(oid(id), critical === null ? zeros(0) : der(1, Uint8Array.of(critical)), der(4, value))
const ca = (pathLength?: number, flag = 0xff) => {
  const limit = pathLength === undefined ? zeros(0) : der(2, Uint8Array.of(pathLength))
  return extension('551d13', 0xff, seq(der(1, Uint8Array.of(flag)), limit))
}
const NO_CA = extension('551d13', 0xff, seq())
const usage = (flags: number, unused: number) =>
  extension('551d0f', 0xff, bits(Uint8Array.of(flags), unused))
const SIGN_CERTIFICATES = usage(0x04, 2)
const SIGN_DOCUMENTS = usage(0x80, 7)
const unknown = (critical: number | null, value = hex('0500')) =>
  extension('2b060104018f0d01', critical, value)
const ECDSA_SHA384 = seq(oid('2a8648ce3d040303'))
const ECDSA_SHA256 = seq(oid('2a8648ce3d040302'))

type Pair = {publicKey: KeyObject; privateKey: KeyObject}
const pair = (namedCurve = 'P-384', paramEncoding: 'named' | 'explicit' = 'named'): Pair =>
  generateKeyPairSync('ec', {namedCurve, paramEncoding})
const spki = (key: Pair): Bytes =>
  Uint8Array.from(key.publicKey.export({type: 'spki', format: 'der'}))
const point = (key: Pair) => spki(key).slice(-97)
const p384 = (value: Bytes) => seq(seq(oid('2a8648ce3d0201'), oid('2b81040022')), bits(value))
const ecdsa = (key: Pair, data: Bytes, dsaEncoding: 'der' | 'ieee-p1363', digest = 'sha384') =>
  Uint8Array.from(sign(digest, data, {key: key.privateKey, dsaEncoding}))

// A fixed client clock, not on a whole second.
export const NOW = Date.UTC(2026, 11, 23, 4, 28, 43, 456)
const SECOND = Math.floor(NOW / 1000) * 1000
const DAY = 86_400_000

// How one certificate differs from a correct one.
type Link = {
  key?: Pair
  signer?: Pair
  issuer?: Bytes
  from?: number
  to?: number | Bytes
  extensions?: Bytes[]
  spki?: Bytes
  version?: Bytes
  algorithm?: Bytes
  outerAlgorithm?: Bytes
  digest?: string
  signature?: (signature: Bytes) => Bytes
  after?: (certificate: Bytes) => Bytes
}
type Chain = {root: Bytes; bundle: Bytes[]; leaf: Bytes; keys: Pair[]}

// Root, `count` intermediates and the leaf. `links` changes certificate i: 0 is the root.
function chain(links: Record<number, Link> = {}, count = 1): Chain {
  const keys = Array.from({length: count + 2}, (_, i) => links[i]?.key ?? pair())
  const certificates = keys.map((key, i) => {
    const link = links[i] ?? {}
    const parent = Math.max(0, i - 1)
    const algorithm = link.algorithm ?? ECDSA_SHA384
    const to = link.to ?? NOW + DAY
    const correct =
      i > count ? [NO_CA, SIGN_DOCUMENTS] : [ca(i === 0 ? undefined : count - i), SIGN_CERTIFICATES]
    const tbs = seq(
      link.version ?? hex('a003020102'),
      der(2, cat([1], random(8))),
      algorithm,
      link.issuer ?? name(`test ${parent}`),
      seq(utc(link.from ?? NOW - DAY), typeof to === 'number' ? utc(to) : to),
      name(`test ${i}`),
      link.spki ?? spki(key),
      der(0xa3, seq(...(link.extensions ?? correct))),
    )
    const signature = bits(ecdsa(link.signer ?? keys[parent], tbs, 'der', link.digest))
    const certificate = seq(
      tbs,
      link.outerAlgorithm ?? algorithm,
      link.signature?.(signature) ?? signature,
    )
    return link.after?.(certificate) ?? certificate
  })
  const leaf = certificates[count + 1]
  return {root: certificates[0], bundle: certificates.slice(0, -1), leaf, keys}
}

// COSE_Sign1 (RFC 9052) around the attestation payload. Changes of `header` are signed.
const ES384 = hex('a1013822')
type Cose = {
  signer?: Pair
  header?: Bytes
  headerItem?: Bytes
  unprotected?: Bytes
  context?: string
  digest?: string
  payloadItem?: (payload: Bytes) => Bytes
  signature?: (raw: Bytes) => Bytes
  message?: (items: Bytes[]) => Bytes
}
function cose(payload: Bytes, key: Pair, change: Cose) {
  const header = bytes(change.header ?? ES384)
  const context = text(change.context ?? 'Signature1')
  const signed = array([context, header, bytes(zeros(0)), bytes(payload)])
  const raw = ecdsa(change.signer ?? key, signed, 'ieee-p1363', change.digest)
  return (change.message ?? array)([
    change.headerItem ?? header,
    change.unprotected ?? hex('a0'),
    change.payloadItem?.(payload) ?? bytes(payload),
    bytes(change.signature?.(raw) ?? raw),
  ])
}

// The server that a client meets: its key, its release and the policy that approves it.
const EPOCH = '0123456789abcdef'.repeat(2)
const keyConfig = (key: Bytes, from: number, to: number, magic = 'PSK1', suite = '647a00010003') =>
  cat(ascii(magic), hex(suite), big(from, 8), big(to, 8), key)
const seed = random(32)
const publicKey: Bytes = ml_kem768_x25519.keygen(seed).publicKey
const KC = keyConfig(publicKey, NOW - 1000, NOW + DAY)
export const KEY = {publicKey, keyId: hash('sha256', KC).slice(0, 8)}
const genuine = chain({}, 0)
const PCRS = [0, 1, 2, 3, 8].map((index): [number, Bytes] => [index, random(48)])
const owner = {mldsa: ml_dsa65.keygen(random(32)), ecdsa: pair()}
export const signers = JSON.stringify({
  mldsa65: b64(owner.mldsa.publicKey),
  ecdsaP384: b64(point(owner.ecdsa)),
})
const release = (change: object = {}, pcrs = PCRS) => ({
  epoch: EPOCH,
  ...Object.fromEntries(
    pcrs
      .filter(([index]) => index !== 3)
      .map(([index, value]) => [`pcr${index}`, Buffer.from(value).toString('hex')]),
  ),
  notAfter: NOW + DAY,
  ...change,
})
type Signing = {
  label?: string
  mldsa65?: (message: Bytes) => Bytes | null
  ecdsaP384?: (message: Bytes) => Bytes | null
  sent?: (json: string) => string
}
// Slow in the mobile app's test runner, so each message is signed once.
const signatures = new Map<string, Bytes>()
const signMldsa = (message: Bytes) => {
  const signature = signatures.get(b64(message)) ?? ml_dsa65.sign(message, owner.mldsa.secretKey)
  signatures.set(b64(message), signature)
  return signature
}
function policy(change: object = {}, signing: Signing = {}) {
  const [issuedAt, expiresAt] = [NOW - DAY, NOW + DAY]
  const type = 'pryv.sealed-policy.v1'
  const releases = [release()]
  const json = JSON.stringify({type, sequence: 7, issuedAt, expiresAt, releases, ...change})
  const message = cat(ascii(signing.label ?? `${type}\0`), hash('sha384', ascii(json)))
  const mldsa65 = (signing.mldsa65 ?? signMldsa)(message)
  const ecdsaP384 = (signing.ecdsaP384 ?? ((data) => ecdsa(owner.ecdsa, data, 'der')))(message)
  return JSON.stringify({
    v: 1,
    policy: b64(ascii(signing.sent?.(json) ?? json)),
    mldsa65: mldsa65 && b64(mldsa65),
    ecdsaP384: ecdsaP384 && b64(ecdsaP384),
  })
}
const POLICY = policy()

// How one attestation differs from a correct one. A new chain brings its own pinned root.
type Change = Cose & {
  chain?: Chain
  root?: Bytes
  timestamp?: number
  // Encoded values. Undefined leaves the field out.
  fields?: Record<string, Bytes | undefined>
  payload?: (fields: Field[]) => Bytes
  nonce?: (nonce: Bytes) => Bytes
  // The key configuration. It is attested as sent, unless `attested` is another one.
  kc?: Bytes
  attested?: Bytes
  policy?: string
}
const pcrMap = (values: Array<[number, Bytes]>) =>
  map(values.map(([index, value]) => [int(index), bytes(value)]))

// The answer of the key route to `nonce`.
function answerKey(nonce: Bytes, change: Change) {
  const links = change.chain ?? genuine
  const kc = change.kc ?? KC
  const values: Record<string, Bytes | undefined> = {
    module_id: text('i-0123456789abcdef0-enc0123456789abcdef'),
    digest: text('SHA384'),
    timestamp: int(change.timestamp ?? NOW - 1000),
    pcrs: pcrMap(PCRS),
    certificate: bytes(links.leaf),
    cabundle: array(links.bundle.map((certificate) => bytes(certificate))),
    public_key: bytes(hash('sha256', change.attested ?? kc)),
    user_data: bytes(ascii(`pryv.sealed.v1:${EPOCH}`)),
    nonce: change.nonce?.(nonce) ?? bytes(nonce),
    ...change.fields,
  }
  const fields = Object.entries(values).flatMap(([key, value]): Field[] =>
    value ? [[text(key), value]] : [],
  )
  const attestation = cose(
    (change.payload ?? map)(fields),
    links.keys[links.keys.length - 1],
    change,
  )
  return JSON.stringify({v: 1, keyConfig: b64(kc), attestation: b64(attestation)})
}

const N384 = hex(
  'ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973',
)
const leafKey = genuine.keys[1]
const good = point(leafKey)
const brainpool = pair('brainpoolP384r1')
const stranger = chain()
const twin = chain({}, 0)
// Two intermediates without limits on the path length, so that only the order can be wrong.
const long = chain(
  {1: {extensions: [ca(), SIGN_CERTIFICATES]}, 2: {extensions: [ca(), SIGN_CERTIFICATES]}},
  2,
)
const leaf = (link: Link, change: Change = {}): Change => ({chain: chain({1: link}, 0), ...change})
const issuer = (link: Link, change: Change = {}): Change => ({chain: chain({1: link}), ...change})
const bundle = (base: Chain, order: (list: Bytes[]) => Bytes[]): Change => ({
  chain: {...base, bundle: order(base.bundle)},
  root: base.root,
})
const pcr = (index: number, value?: Bytes): Change => {
  const rest = PCRS.filter(([other]) => other !== index)
  return {fields: {pcrs: pcrMap(value ? [...rest, [index, value]] : rest)}}
}
const morePcrs = (...extra: Field[]): Change => ({
  fields: {pcrs: map([...PCRS.map(([i, value]): Field => [int(i), bytes(value)]), ...extra])},
})
const openPcrs = open(5, ...PCRS.flatMap(([i, value]) => [int(i), bytes(value)]))
const openMap =
  (...extra: Bytes[]) =>
  (fields: Field[]) =>
    open(5, ...fields.flat(), ...extra)
const user = (value: string): Change => ({fields: {user_data: bytes(ascii(value))}})
const attestedKey = (key: Bytes): Change => ({kc: keyConfig(key, NOW - 1000, NOW + DAY)})
const x25519 = (value: string) =>
  attestedKey(cat(publicKey.slice(0, 1184), hex(value.padEnd(64, '0'))))
const zeroPcrs = PCRS.map(([index]): [number, Bytes] => [index, zeros(48)])

// Each case, the check that must refuse it (null: the client must accept it), and the change.
// biome-ignore format: one case per line
const EVIDENCE: Array<[name: string, reason: string | null, change: Change]> = [
  ['a correct document', null, {}],
  ['tag 18', null, {message: (items) => cat([0xd2], array(items))}],
  ['one intermediate', null, {chain: chain()}],
  ['seven intermediates', null, {chain: chain({}, 7)}],
  ['an unknown extension that is not critical', null, leaf({extensions: [NO_CA, SIGN_DOCUMENTS, unknown(null)]})],
  // As Nitro hypervisors have sent it since 2025.
  ['a payload map of indefinite length', null, {payload: openMap()}],

  // The envelope and its signature
  ['a stranger\'s signature', 'signature', {signer: pair()}],
  ['the signature of its issuer', 'signature', {signer: genuine.keys[0]}],
  ['a changed payload', 'signature', {payloadItem: (payload) => bytes(flip(payload, 20))}],
  ['another algorithm in the header', 'cose', {header: hex('a10126')}],
  ['another algorithm sent in place of the signed one', 'cose', {headerItem: hex('43a10126')}],
  ['the algorithm outside the signature', 'cose', {header: hex('a0'), unprotected: ES384}],
  ['a critical header that the client does not know', 'cose', {header: hex('a301382202811863186301')}],
  ['the algorithm twice', 'cbor', {header: hex('a20126013822')}],
  ['the algorithm in a longer form', 'cbor', {header: hex('a101390022')}],
  ['the header as a map', 'cose', {headerItem: ES384}],
  ['data in the unsigned header', 'cose', {unprotected: hex('a1044101')}],
  ['an unsigned header that is not a map', 'cose', {unprotected: hex('40')}],
  ['a DER signature', 'cose', {signature: (raw) => seq(der(2, cat([0], raw.slice(0, 48))), der(2, cat([0], raw.slice(48))))}],
  ['a signature with one more byte', 'cose', {signature: (raw) => cat(raw, [0])}],
  ['an all-zero signature', 'signature', {signature: () => zeros(96)}],
  ['r and s equal to the group order', 'signature', {signature: () => cat(N384, N384)}],
  ['a signature for another COSE structure', 'signature', {context: 'Signature'}],
  ['a SHA-256 signature', 'signature', {digest: 'sha256'}],
  ['a detached payload', 'cose', {payloadItem: () => NULL}],
  ['another tag', 'cbor', {message: (items) => cat([0xd8, 98], array(items))}],
  ['five items', 'cose', {message: (items) => array([...items, NULL])}],

  // The leaf's key
  ['a P-256 key', 'certificate', leaf({key: pair('P-256')}, {signature: (raw) => cat(zeros(16), raw.slice(0, 32), zeros(16), raw.slice(32))})],
  ['another curve under the name P-384', 'signature', leaf({key: brainpool, spki: p384(point(brainpool))})],
  ['explicit curve parameters', 'certificate', leaf({key: pair('P-384', 'explicit')})],
  ['a key that is not on the curve', 'signature', leaf({key: leafKey, spki: p384(flip(good, 96))})],
  ['a key at infinity', 'certificate', leaf({key: leafKey, spki: p384(zeros(1))})],
  ['a key in hybrid form', 'certificate', leaf({key: leafKey, spki: p384(cat([6 | (good[96] & 1)], good.slice(1)))})],

  // The certificate path
  ['a root with the same names and another key', 'root', {chain: twin, root: genuine.root}],
  ['a stranger\'s chain below the genuine root', 'certificate signature', {chain: {...stranger, bundle: [genuine.root, stranger.bundle[1]]}, root: genuine.root}],
  ['a stranger\'s leaf below the genuine chain', 'certificate signature', {chain: {...twin, bundle: genuine.bundle}, root: genuine.root}],
  ['a changed root', 'root', bundle(genuine, ([root, ...rest]) => [flip(root, root.length - 1), ...rest])],
  ['a reversed bundle', 'root', bundle(long, (list) => [...list].reverse())],
  ['two intermediates exchanged', 'issuer name', bundle(long, ([root, a, b]) => [root, b, a])],
  ['a missing intermediate', 'issuer name', bundle(long, ([root, a]) => [root, a])],
  ['an unrelated certificate at the end', 'issuer name', bundle(long, (list) => [...list, stranger.bundle[1]])],
  ['the root twice', 'cabundle', bundle(long, ([root, ...rest]) => [root, root, ...rest])],
  ['an empty bundle', 'payload', bundle(genuine, () => [])],
  ['nine certificates in the bundle', 'payload', bundle(genuine, () => Array(9).fill(genuine.root))],
  ['an issuer that is not a CA', 'issuer constraints', issuer({extensions: [NO_CA, SIGN_CERTIFICATES]})],
  ['an issuer without basicConstraints', 'issuer constraints', issuer({extensions: [SIGN_CERTIFICATES]})],
  ['an issuer without keyCertSign', 'issuer constraints', issuer({extensions: [ca(0), SIGN_DOCUMENTS]})],
  ['an issuer without keyUsage', 'issuer constraints', issuer({extensions: [ca(0)]})],
  ['a leaf that issued another leaf', 'issuer constraints', {chain: chain({2: {extensions: [NO_CA, SIGN_DOCUMENTS]}}, 2)}],
  ['a path longer than its issuer allows', 'path length', {chain: chain({1: {extensions: [ca(0), SIGN_CERTIFICATES]}}, 2)}],
  ['a leaf that is a CA', 'leaf constraints', leaf({extensions: [ca(), SIGN_DOCUMENTS]})],
  ['a leaf that is a CA, written as 01', 'certificate', leaf({extensions: [ca(undefined, 1), SIGN_DOCUMENTS]})],
  ['a leaf that may not sign', 'leaf constraints', leaf({extensions: [NO_CA, usage(0x40, 6)]})],
  ['a leaf that may sign certificates', 'leaf constraints', leaf({extensions: [NO_CA, usage(0x84, 2)]})],
  ['an unknown critical extension', 'certificate', leaf({extensions: [NO_CA, SIGN_DOCUMENTS, unknown(0xff)]})],
  ['an unknown critical extension, written as 01', 'certificate', issuer({extensions: [ca(0), SIGN_CERTIFICATES, unknown(1)]})],
  ['name constraints', 'certificate', issuer({extensions: [ca(0), SIGN_CERTIFICATES, extension('551d1e', 0xff, seq())]})],
  ['basicConstraints twice', 'certificate', issuer({extensions: [NO_CA, ca(0), SIGN_CERTIFICATES]})],
  ['a leaf that starts now', null, leaf({from: SECOND}, {timestamp: SECOND})],
  ['a leaf that ends now', null, leaf({to: SECOND}, {timestamp: SECOND})],
  ['a leaf that starts in a second', 'validity', leaf({from: SECOND + 1000}, {timestamp: SECOND})],
  ['a leaf that ended a second ago', 'validity', leaf({to: SECOND - 1000}, {timestamp: SECOND})],
  ['an intermediate that ended a second ago', 'validity', issuer({to: SECOND - 1000}, {timestamp: SECOND})],
  ['an end without a time zone', 'certificate', leaf({to: time('300101000000')})],
  ['an end on 30 February', 'certificate', leaf({to: time('300230000000Z')})],
  ['an end in the year 50, which is 1950', 'validity', leaf({to: time('500101000000Z')})],
  ['an issuer name in another string type', 'issuer name', leaf({issuer: name('test 0', 0x13)})],
  ['a certificate signed with SHA-256', 'certificate', leaf({digest: 'sha256', algorithm: ECDSA_SHA256})],
  ['a certificate signed with SHA-256 under the name SHA-384', 'certificate signature', leaf({digest: 'sha256'})],
  ['two different algorithms in one certificate', 'certificate', leaf({outerAlgorithm: ECDSA_SHA256})],
  ['a certificate changed after signing', 'certificate signature', leaf({after: (certificate) => flip(certificate, 20)})],
  ['a certificate with one more byte', 'certificate', leaf({after: (certificate) => cat(certificate, [0])})],
  ['a certificate signature with unused bits', 'certificate', leaf({signature: (value) => bits(value.slice(3), 1)})],
  ['a version 1 certificate', 'certificate', issuer({version: zeros(0)})],
  ['a certificate above 1,024 bytes', 'certificate', leaf({extensions: [NO_CA, SIGN_DOCUMENTS, unknown(null, random(700))]})],

  // CBOR
  ['a second nonce', 'cbor', {payload: (fields) => map([...fields, [text('nonce'), bytes(random(32))]])}],
  ['a second nonce, its name in a longer form', 'cbor', {payload: (fields) => map([...fields, [text('nonce', 1), bytes(random(32))]])}],
  ['a second value for PCR0', 'cbor', morePcrs([int(0), bytes(random(48))])],
  ['a second value for PCR0, its index in a longer form', 'cbor', morePcrs([int(0, 1), bytes(random(48))])],
  ['a byte after the document', 'cbor', {message: (items) => cat(array(items), [0])}],
  ['a byte after the payload', 'cbor', {payload: (fields) => cat(map(fields), [0])}],
  ['a message of indefinite length', 'cbor', {message: (items) => open(4, ...items)}],
  ['a nonce of indefinite length', 'cbor', {nonce: (nonce) => open(2, bytes(nonce))}],
  ['PCRs of indefinite length', 'cbor', {fields: {pcrs: openPcrs}}],
  ['PCRs of indefinite length in a payload of indefinite length', 'cbor', {fields: {pcrs: openPcrs}, payload: openMap()}],
  ['an indefinite payload without its end', 'cbor', {payload: (fields) => openMap()(fields).slice(0, -1)}],
  ['an indefinite payload that ends after a name', 'cbor', {payload: openMap(text('x'))}],
  ['an indefinite payload with a second nonce', 'cbor', {payload: openMap(text('nonce'), bytes(random(32)))}],
  ['an indefinite payload with two ends', 'cbor', {payload: (fields) => cat(openMap()(fields), [0xff])}],
  ['an indefinite payload that is an array', 'cbor', {payload: (fields) => open(4, ...fields.flat())}],
  ['a payload head in a longer form', 'cbor', {payload: (fields) => map(fields, 1)}],
  ['a payload length in a longer form', 'cbor', {payloadItem: (payload) => bytes(payload, 4)}],
  ['a string that claims 2^32 - 1 bytes', 'cbor', {fields: {user_data: hex('5affffffff00')}}],
  ['a list that claims 2^64 - 1 items', 'integer', {fields: {user_data: hex('9bffffffffffffffff00')}}],
  ['a thousand nested lists', 'cbor', {fields: {user_data: hex(`${'81'.repeat(1000)}00`)}}],
  ['a name that is not UTF-8', 'utf-8', {fields: {module_id: hex('62c080')}}],

  // Contents
  ['an unknown field', 'payload', {fields: {debug: hex('f5')}}],
  ['a missing field', 'payload', {fields: {digest: undefined}}],
  ['another digest', 'payload', {fields: {digest: text('SHA256')}}],
  // AWS signs these for ordinary EC2 instances, below the same root.
  ['the document of an EC2 instance', 'payload', {fields: {pcrs: undefined, nitrotpm_pcrs: pcrMap(PCRS)}}],
  ['no PCR0', 'pcrs', pcr(0)],
  ['no PCR8', 'pcrs', pcr(8)],
  ['a zero PCR0', 'pcrs', pcr(0, zeros(48))],
  ['one other bit in PCR2', 'release', pcr(2, flip(PCRS[2][1], 47))],
  ['a PCR of 32 bytes', 'payload', pcr(1, random(32))],
  ['a PCR with the index 32', 'payload', morePcrs([int(32), bytes(random(48))])],
  ['PCR0 and PCR1 exchanged', 'release', {fields: {pcrs: pcrMap(PCRS.map(([i, value]) => [i > 1 ? i : 1 - i, value]))}}],
  ['a document exactly 300 s old', null, {timestamp: NOW - 300_000}],
  ['a document more than 300 s old', 'timestamp', {timestamp: NOW - 300_001}],
  ['a document exactly 60 s ahead', null, {timestamp: NOW + 60_000}],
  ['a document more than 60 s ahead', 'timestamp', {timestamp: NOW + 60_001}],
  ['no nonce', 'nonce', {nonce: () => NULL}],
  ['the nonce of another request', 'nonce', {nonce: () => bytes(random(32))}],
  ['a part of the nonce', 'nonce', {nonce: (nonce) => bytes(nonce.slice(0, 31))}],
  ['the nonce and one more byte', 'nonce', {nonce: (nonce) => bytes(cat(nonce, [0]))}],
  ['no key', 'public_key', {fields: {public_key: NULL}}],
  ['the key of another server', 'public_key', {kc: keyConfig(ml_kem768_x25519.keygen(random(32)).publicKey, NOW, NOW + DAY), attested: KC}],
  ['a key changed after it was attested', 'public_key', {kc: flip(KC, 1241), attested: KC}],
  ['another key exchange', 'key config', {kc: keyConfig(publicKey, NOW, NOW + DAY, 'PSK1', '002000010003')}],
  ['another version of the key configuration', 'key config', {kc: keyConfig(publicKey, NOW, NOW + DAY, 'PSK2')}],
  ['a key configuration with one more byte', 'key config', {kc: cat(KC, [0])}],
  ['a key for exactly 7 days', null, {kc: keyConfig(publicKey, NOW - DAY, NOW + 6 * DAY)}],
  ['a key for more than 7 days', 'key lifetime', {kc: keyConfig(publicKey, NOW - DAY, NOW + 6 * DAY + 1)}],
  ['a key that starts in more than 60 s', 'key window', {kc: keyConfig(publicKey, NOW + 60_001, NOW + DAY)}],
  ['a key that ends now', 'key window', {kc: keyConfig(publicKey, NOW - DAY, NOW)}],
  ['an ML-KEM key with the number 3,329', 'key config', attestedKey(cat([0x01, (publicKey[1] & 0xf0) | 0x0d], publicKey.slice(2)))],
  ['an X25519 key of order 4', 'key config', x25519('01')],
  ['an X25519 key of order 8', 'key config', x25519('e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800')],
  ['an all-zero key', 'key config', attestedKey(zeros(1216))],
  ['the evidence of the TLS check', 'user_data', user(`pryv.strict-tls.v1:${EPOCH}`)],
  ['an epoch in capitals', 'user_data', user(`pryv.sealed.v1:${EPOCH.toUpperCase()}`)],
  ['an epoch that ends with a line feed', 'user_data', user(`pryv.sealed.v1:${EPOCH.slice(1)}\n`)],
  ['the epoch of no release', 'release', user(`pryv.sealed.v1:${'a'.repeat(32)}`)],

  // With another policy. A client keeps the newest sequence it has seen, so these come last.
  ['a debug enclave, though the policy names zeros', 'pcrs', {fields: {pcrs: pcrMap(zeroPcrs)}, policy: policy({sequence: 8, releases: [release({}, zeroPcrs)]})}],
  ['a release that ends now', 'release', {policy: policy({sequence: 9, releases: [release({notAfter: NOW})]})}],
  ['a release that the policy no longer lists', 'release', {policy: policy({sequence: 10, releases: []})}],
]
export const evidenceCases = EVIDENCE.map(([caseName, reason, change]) => ({
  name: caseName,
  reason,
  root: change.root ?? change.chain?.root ?? genuine.root,
  policy: change.policy ?? POLICY,
  answer: (nonce: Bytes) => answerKey(nonce, change),
}))

// Candidate policies, the sequence accepted earlier, and the check that must refuse them.
const other = {mldsa: ml_dsa65.keygen(random(32)), ecdsa: pair()}
const byStranger = {ecdsaP384: (message: Bytes) => ecdsa(other.ecdsa, message, 'der')}
// biome-ignore format: one case per line
export const policyCases: Array<[name: string, reason: string | null, candidates: Array<string | null>, stored?: number]> = [
  ['a correct one', null, [policy()]],
  ['one issued exactly 300 s ahead', null, [policy({issuedAt: NOW + 300_000})]],
  ['one issued more than 300 s ahead', 'policy issuedAt', [policy({issuedAt: NOW + 300_001})]],
  ['one for exactly 14 days', null, [policy({expiresAt: NOW + 13 * DAY})]],
  ['one for more than 14 days', 'policy lifetime', [policy({expiresAt: NOW + 13 * DAY + 1})]],
  ['one that expires now', 'policy expired', [policy({expiresAt: NOW})]],
  ['one older than the accepted one', 'policy rollback', [policy()], 8],
  ['a newer one that has expired', 'policy expired', [policy(), policy({sequence: 8, expiresAt: NOW})]],
  ['two with one sequence', 'policy conflict', [policy(), policy({expiresAt: NOW + 1})]],
  ['a correct one next to a stranger\'s newer one', null, [policy(), policy({sequence: 8, releases: []}, byStranger)]],
  ['no ML-DSA signature', 'base64', [policy({}, {mldsa65: () => null})]],
  ['an empty ML-DSA signature', 'policy signature', [policy({}, {mldsa65: () => zeros(0)})]],
  ['a stranger\'s ML-DSA signature', 'policy signature', [policy({}, {mldsa65: (message) => ml_dsa65.sign(message, other.mldsa.secretKey)})]],
  ['an ML-DSA signature with one more byte', 'policy signature', [policy({}, {mldsa65: (message) => cat(signMldsa(message), [0])})]],
  ['an ML-DSA signature made for a context', 'policy signature', [policy({}, {mldsa65: (message) => ml_dsa65.sign(message, owner.mldsa.secretKey, {context: ascii('x')})})]],
  ['no ECDSA signature', 'base64', [policy({}, {ecdsaP384: () => null})]],
  ['a stranger\'s ECDSA signature', 'policy signature', [policy({}, byStranger)]],
  ['an ECDSA signature with SHA-256', 'policy signature', [policy({}, {ecdsaP384: (message) => ecdsa(owner.ecdsa, message, 'der', 'sha256')})]],
  ['one signed for another purpose', 'policy signature', [policy({}, {label: 'pryv.other.v1\0'})]],
  ['one signed without the zero byte', 'policy signature', [policy({}, {label: 'pryv.sealed-policy.v1'})]],
  ['one changed after signing', 'policy signature', [policy({}, {sent: (json) => json.replace('"sequence":7', '"sequence":9')})]],
  ['one of another type', 'policy', [policy({type: 'pryv.other.v1'})]],
  ['an unknown field', 'policy', [policy({minimum: 1})]],
  ['an unknown field in a release', 'policy', [policy({releases: [release({debug: true})]})]],
  ['a sequence as text', 'policy', [policy({sequence: '7'})]],
  ['a measurement in capitals', 'policy', [policy({releases: [release({pcr0: 'A'.repeat(96)})]})]],
  ['nothing', 'policy', [null]],
]

// The enclave's answer to a sealed request, from its key exchange (RFC 9180 with X-Wing) on.
const hmac = (key: Bytes, ...data: Bytes[]): Bytes =>
  Uint8Array.from(
    createHmac('sha256', key)
      .update(cat(...data))
      .digest(),
  )
const expand = (key: Bytes, info: Bytes, size: number) => {
  const block = hmac(key, info, Uint8Array.of(1))
  return cat(block, hmac(key, block, info, Uint8Array.of(2))).slice(0, size)
}
const SUITE = cat(ascii('HPKE-v1HPKE'), hex('647a00010003'))
const extractLabel = (salt: Bytes, label: string, data = zeros(0)) =>
  hmac(salt, SUITE, ascii(label), data)
const expandLabel = (key: Bytes, label: string, info: Bytes) =>
  expand(key, cat([0, 32], SUITE, ascii(label), info), 32)
export function answerTo(request: Bytes) {
  const [header, enc] = [request.slice(0, 18), request.slice(18, 1138)]
  const info = cat(ascii('pryv.sealed.v1 request\0'), header)
  const none = zeros(32)
  const context = cat([0], extractLabel(none, 'psk_id_hash'), extractLabel(none, 'info_hash', info))
  const secret = extractLabel(ml_kem768_x25519.decapsulate(enc, seed), 'secret')
  const exporter = expandLabel(secret, 'exp', context)
  const nonce = random(32)
  const prk = hmac(cat(enc, nonce), expandLabel(exporter, 'sec', ascii('pryv.sealed.v1 response')))
  const [key, base] = [expand(prk, ascii('key'), 32), expand(prk, ascii('nonce'), 12)]
  const frame = (index: number, flag: number, data: Bytes, plain?: Bytes) => {
    const content = cat(big(data.length, 4), data)
    const padded = plain ?? cat(content, zeros((1024 - (content.length % 1024)) % 1024))
    const count = big(index, 12)
    const iv = base.map((byte, i) => byte ^ count[i])
    const cipher = createCipheriv('chacha20-poly1305', key, iv, {authTagLength: 16})
    cipher.setAAD(Uint8Array.of(flag), {plaintextLength: padded.length})
    const sealed = cat(cipher.update(padded), cipher.final(), cipher.getAuthTag())
    return cat([flag], big(sealed.length, 4), sealed)
  }
  const start = (value: unknown = {v: 1, status: 200, headers: []}) =>
    frame(0, 0, ascii(JSON.stringify(value)))
  return {nonce, frame, start}
}
type Answer = ReturnType<typeof answerTo>
export const TEXT = ['{"delta":"Hello"}\n', '{"complete":true}\n']
const [first, last] = TEXT.map(ascii)
export const whole = ({nonce, start, frame}: Answer) =>
  cat(nonce, start(), frame(1, 0, first), frame(2, 1, last))
const starting =
  (value: unknown) =>
  ({nonce, start, frame}: Answer) =>
    cat(nonce, start(value), frame(1, 1, last))
const holding =
  (plain: Bytes) =>
  ({nonce, start, frame}: Answer) =>
    cat(nonce, start(), frame(1, 0, first, plain), frame(2, 1, last))
const claiming =
  (size: number) =>
  ({nonce, start}: Answer) =>
    cat(nonce, start(), [0], big(size, 4))

// Answers, and the check that must refuse them. `b` answers another request to the same key.
// biome-ignore format: one case per line
export const answerCases: Array<[name: string, reason: string | null, make: (a: Answer, b: Answer) => Bytes]> = [
  ['a whole one', null, whole],
  ['frames exchanged', 'frame authentication', ({nonce, start, frame}) => cat(nonce, start(), frame(2, 1, last), frame(1, 0, first))],
  ['a frame twice', 'frame authentication', ({nonce, start, frame}) => cat(nonce, start(), frame(1, 0, first), frame(1, 0, first), frame(2, 1, last))],
  ['a frame left out', 'frame authentication', ({nonce, start, frame}) => cat(nonce, start(), frame(2, 1, last))],
  ['the answer to another request', 'frame authentication', (_, b) => whole(b)],
  ['one frame of the answer to another request', 'frame authentication', (a, b) => cat(a.nonce, a.start(), b.frame(1, 0, first), a.frame(2, 1, last))],
  ['another nonce', 'frame authentication', (a) => flip(whole(a), 0)],
  ['an earlier end, set on the way', 'frame authentication', ({nonce, start, frame}) => cat(nonce, start(), [1], frame(1, 0, first).slice(1))],
  ['an unknown flag', 'frame flag', ({nonce, start, frame}) => cat(nonce, start(), frame(1, 2, last))],
  ['only a head', 'final head', ({nonce, frame}) => cat(nonce, frame(0, 1, ascii('{"v":1,"status":200,"headers":[]}')))],
  ['no head', 'head', ({nonce, frame}) => cat(nonce, frame(0, 0, first), frame(1, 1, last))],
  ['a head of another version', 'head', starting({v: 2, status: 200, headers: []})],
  ['a head with a status as text', 'head', starting({v: 1, status: '200', headers: []})],
  ['a head with a line break in a header', 'head', starting({v: 1, status: 200, headers: [['a', 'b\r\nc: d']]})],
  ['a frame that claims 4 GB', 'frame length', claiming(2 ** 32 - 1)],
  ['a frame above the limit', 'frame length', claiming(65552 + 1024)],
  ['an empty frame', 'frame length', claiming(16)],
  ['a length beyond its frame', 'frame padding', holding(cat(big(1021, 4), zeros(1020)))],
  ['padding that is not zero', 'frame padding', holding(cat(zeros(1023), [1]))],
  ['a byte after the end', 'trailing bytes', (a) => cat(whole(a), [0])],
]
