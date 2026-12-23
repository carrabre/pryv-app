import {check, fromBase64} from './bytes'
import {decodeCbor, encodeCbor} from './cbor'
import {verifyCertificatePath, verifyP384} from './x509'

// AWS Nitro Enclaves Root G1 (CN=aws.nitro-enclaves), DER. Source: root.pem in
// https://aws-nitro-enclaves.amazonaws.com/AWS_NitroEnclaves_Root-G1.zip, downloaded 2026-12-20.
// SHA-256 fingerprint 64:1A:03:21:A3:E2:44:EF:E4:56:46:31:95:D6:06:31:7E:D7:CD:CC:3C:17:56:E0:98:
// 93:F3:C6:8F:79:BB:5B, as published in "Verifying the root of trust",
// https://docs.aws.amazon.com/enclaves/latest/user/verify-root.html
export const AWS_NITRO_ROOT_G1 = fromBase64(
  'MIICETCCAZagAwIBAgIRAPkxdWgbkK/hHUbMtOTn+FYwCgYIKoZIzj0EAwMwSTELMAkGA1UEBhMCVVMxDzANBgNVBAoMBkFtYXpvbjEMMAoGA1UECwwDQVdTMRswGQYDVQQDDBJhd3Mubml0cm8tZW5jbGF2ZXMwHhcNMTkxMDI4MTMyODA1WhcNNDkxMDI4MTQyODA1WjBJMQswCQYDVQQGEwJVUzEPMA0GA1UECgwGQW1hem9uMQwwCgYDVQQLDANBV1MxGzAZBgNVBAMMEmF3cy5uaXRyby1lbmNsYXZlczB2MBAGByqGSM49AgEGBSuBBAAiA2IABPwCVOumCMHzaHDimtqQvkY4MpJzbolL//Zy2YlES1BR5TSksfbb48C8WBoyt7F2Bw7eEtaaP+ohG2bnUs990d0JX28TcPQXCEPZ3BABIeTPYwEoCWZEh8l5YoQwTcU/9KNCMEAwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4EFgQUkCW1DdkFR+eWw5b6cp3PmanfS5YwDgYDVR0PAQH/BAQDAgGGMAoGCCqGSM49BAMDA2kAMGYCMQCjfy+Rocm9Xue4YnwWmNJVA44fA0P5W2OpYow9OYCVRaEevL8uO1XYru5xtMPWrfMCMQCi85sWBbJwKKXdS6BptQFuZbT73o/gBh1qUxl/nNr12UO8Yfwr6wPLb+6NIwLz3/Y=',
)

export type NitroDocument = {
  moduleId: string
  timestamp: number
  pcrs: Map<number, Uint8Array>
  certificate: Uint8Array
  cabundle: Uint8Array[]
  // AWS encodes absent optional fields as null. Pryv checks require byte strings.
  publicKey: Uint8Array | null
  userData: Uint8Array | null
  nonce: Uint8Array | null
}

const FIELDS = [
  'module_id',
  'digest',
  'timestamp',
  'pcrs',
  'certificate',
  'cabundle',
  'public_key',
  'user_data',
  'nonce',
]

// AWS Nitro check, spec steps 1-4 and the step 5 freshness window: COSE_Sign1 structure, payload
// schema, the signed timestamp within [now - 300 s, now + 60 s], the certificate path to `root` at
// that timestamp (AWS leaf certificates are issued seconds before use, so a slightly slow client
// clock must not fail them), and the ES384 signature. No other Pryv semantics.
export function verifyNitroDocument(
  attestation: Uint8Array,
  root: Uint8Array,
  now: number,
): NitroDocument {
  // Step 1. NSM may prefix CBOR tag 18 (0xd2); any other tag fails to decode.
  const cose = decodeCbor(attestation[0] === 0xd2 ? attestation.subarray(1) : attestation)
  check(Array.isArray(cose) && cose.length === 4, 'cose')
  const [header, unprotected, payload, signature] = cose
  check(
    header instanceof Uint8Array &&
      unprotected instanceof Map &&
      unprotected.size === 0 &&
      payload instanceof Uint8Array &&
      signature instanceof Uint8Array &&
      signature.length === 96,
    'cose',
  )
  const algorithm = decodeCbor(header)
  check(algorithm instanceof Map && algorithm.size === 1 && algorithm.get(1) === -35, 'cose')

  // Step 2. Nitro hypervisors have written this map with an indefinite length since 2025. The
  // signature covers its bytes, so nobody else chooses the form.
  const fields = decodeCbor(payload, true)
  check(
    fields instanceof Map && fields.size === FIELDS.length && FIELDS.every((k) => fields.has(k)),
    'payload',
  )
  const moduleId = fields.get('module_id')
  const timestamp = fields.get('timestamp')
  const pcrs = fields.get('pcrs')
  const certificate = fields.get('certificate')
  const cabundle = fields.get('cabundle')
  check(typeof moduleId === 'string' && moduleId.length > 0, 'payload')
  check(
    fields.get('digest') === 'SHA384' && typeof timestamp === 'number' && timestamp >= 0,
    'payload',
  )
  check(pcrs instanceof Map && pcrs.size <= 32, 'payload')
  for (const [index, value] of pcrs) {
    check(
      typeof index === 'number' &&
        index >= 0 &&
        index <= 31 &&
        value instanceof Uint8Array &&
        value.length === 48,
      'payload',
    )
  }
  check(certificate instanceof Uint8Array && Array.isArray(cabundle), 'payload')
  check(cabundle.length >= 1 && cabundle.length <= 8, 'payload')
  const bundle = cabundle.map((item) => {
    check(item instanceof Uint8Array, 'payload')
    return item
  })
  const [publicKey, userData, nonce] = ['public_key', 'user_data', 'nonce'].map((key) => {
    const value = fields.get(key)
    check(value === null || value instanceof Uint8Array, 'payload')
    return value
  })

  // Step 5's window first, then step 3 at the signed timestamp.
  check(timestamp >= now - 300_000 && timestamp <= now + 60_000, 'timestamp')
  const leafKey = verifyCertificatePath(root, bundle, certificate, timestamp)
  // Step 4. Sig_structure = ["Signature1", protected, h'', payload]; signature is r || s.
  const signed = encodeCbor(['Signature1', header, new Uint8Array(0), payload])
  check(verifyP384(signature, signed, leafKey, 'compact'), 'signature')
  return {
    moduleId,
    timestamp,
    pcrs: pcrs as Map<number, Uint8Array>,
    certificate,
    cabundle: bundle,
    publicKey,
    userData,
    nonce,
  }
}
