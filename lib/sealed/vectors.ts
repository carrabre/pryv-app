// Shared test vectors (docs/SEALED_INFERENCE.md, "Shared test vectors"). checkVectors() runs
// unchanged in Node and in the mobile test suite.
import {ml_kem768_x25519} from '@noble/post-quantum/hybrid.js'
import {check, fromHex, toHex} from './bytes'
import {XWING} from './hpke'
import {
  encodeKeyConfig,
  openRequest,
  pad,
  parseKeyConfig,
  ResponseDecoder,
  sealRequest,
  sealResponse,
  unpad,
} from './protocol'

export type XWingVector = {seed: string; pk: string; eseed: string; ct: string; ss: string}
export type SealedVector = {
  seed: string
  notBeforeMs: number
  notAfterMs: number
  keyConfig: string
  keyId: string
  encapRandomness: string
  innerRequest: string
  sealedRequest: string
  sharedSecret: string
  exportedSecret: string
  responseNonce: string
  responseFrames: string[]
  sealedResponse: string
}
export type Vectors = {version: 1; xwing: XWingVector[]; sealed: SealedVector[]}

// responseFrames are the full padded pt_i; innerRequest is the unpadded JSON.
const frameData = (hex: string) => {
  const data = unpad(fromHex(hex), 1024, 'vector frame')
  check(toHex(pad(data, 1024)) === hex, 'vector frame')
  return data
}

type SealedInputs = Pick<
  SealedVector,
  | 'seed'
  | 'notBeforeMs'
  | 'notAfterMs'
  | 'encapRandomness'
  | 'innerRequest'
  | 'responseNonce'
  | 'responseFrames'
>

export function sealedVector(inputs: SealedInputs): SealedVector {
  const {publicKey} = ml_kem768_x25519.keygen(fromHex(inputs.seed))
  const keyConfig = encodeKeyConfig(publicKey, inputs.notBeforeMs, inputs.notAfterMs)
  const key = parseKeyConfig(keyConfig)
  const sealed = sealRequest(key, fromHex(inputs.innerRequest), fromHex(inputs.encapRandomness))
  const frames = inputs.responseFrames.map(frameData)
  return {
    seed: inputs.seed,
    notBeforeMs: inputs.notBeforeMs,
    notAfterMs: inputs.notAfterMs,
    keyConfig: toHex(keyConfig),
    keyId: toHex(key.keyId),
    encapRandomness: inputs.encapRandomness,
    innerRequest: inputs.innerRequest,
    sealedRequest: toHex(sealed.body),
    sharedSecret: toHex(sealed.sharedSecret),
    exportedSecret: toHex(sealed.responseKey.secret),
    responseNonce: inputs.responseNonce,
    responseFrames: inputs.responseFrames,
    sealedResponse: toHex(sealResponse(sealed.responseKey, fromHex(inputs.responseNonce), frames)),
  }
}

// Recomputes every field and checks the enclave-side operations. Throws on the first mismatch.
export function checkVectors(vectors: Vectors) {
  check(vectors.version === 1 && vectors.xwing.length > 0 && vectors.sealed.length > 0, 'vectors')
  for (const vector of vectors.xwing) {
    const {publicKey} = ml_kem768_x25519.keygen(fromHex(vector.seed))
    check(toHex(publicKey) === vector.pk, 'x-wing pk')
    const {sharedSecret, enc} = XWING.encap(publicKey, fromHex(vector.eseed))
    check(toHex(enc) === vector.ct && toHex(sharedSecret) === vector.ss, 'x-wing encap')
    check(toHex(XWING.decap(enc, fromHex(vector.seed))) === vector.ss, 'x-wing decap')
  }
  for (const vector of vectors.sealed) {
    const expected = sealedVector(vector)
    for (const field of Object.keys(expected) as Array<keyof SealedVector>) {
      check(JSON.stringify(expected[field]) === JSON.stringify(vector[field]), `sealed ${field}`)
    }
    const key = parseKeyConfig(fromHex(vector.keyConfig))
    const opened = openRequest(fromHex(vector.sealedRequest), fromHex(vector.seed), key.keyId)
    check(toHex(opened.inner) === vector.innerRequest, 'sealed request opening')
    check(toHex(opened.responseKey.secret) === vector.exportedSecret, 'sealed export')
    const decoder = new ResponseDecoder(opened.responseKey)
    const frames = decoder.push(fromHex(vector.sealedResponse))
    decoder.end()
    check(
      JSON.stringify(frames.map((data) => toHex(pad(data, 1024)))) ===
        JSON.stringify(vector.responseFrames),
      'sealed response',
    )
  }
}
