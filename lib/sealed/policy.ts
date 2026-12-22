import {sha256, sha384} from '@noble/hashes/sha2.js'
import {ml_dsa65} from '@noble/post-quantum/ml-dsa.js'
import {check, concat, decodeUtf8, fromBase64, SealedError, toHex, utf8} from './bytes'
import {verifyP384} from './x509'

export type SignerKeys = {mldsa65: Uint8Array; ecdsaP384: Uint8Array}
export type Release = {
  epoch: string
  pcr0: string
  pcr1: string
  pcr2: string
  pcr8: string
  notAfter: number
}
export type ReleasePolicy = {
  sequence: number
  issuedAt: number
  expiresAt: number
  releases: Release[]
  // SHA-256 of the exact signed policy bytes, lowercase hex.
  sha256: string
}
// The accepted policy (web: localStorage, mobile: SecureStore). `sha256` is null only for a
// record migrated from a store that kept the sequence alone.
export type AcceptedPolicy = {sequence: number; sha256: string | null}
export type PolicyStore = {
  load(): AcceptedPolicy | null
  save(accepted: {sequence: number; sha256: string}): void
}

const MAX_LIFETIME_MS = 14 * 24 * 60 * 60 * 1000

function json(text: string, reason: string) {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new SealedError(reason)
  }
}

function fields(value: unknown, keys: string[], reason: string) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), reason)
  check(Object.keys(value).sort().join() === [...keys].sort().join(), reason)
  return value as Record<string, unknown>
}

const isTime = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0
const isHex = (value: unknown, length: number) =>
  typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value)

// {"mldsa65": "<base64 1952-byte key>", "ecdsaP384": "<base64 97-byte uncompressed point>"}
export function parseSigners(text: string): SignerKeys {
  const value = fields(json(text, 'signers'), ['mldsa65', 'ecdsaP384'], 'signers')
  const mldsa65 = fromBase64(value.mldsa65 as string)
  const ecdsaP384 = fromBase64(value.ecdsaP384 as string)
  check(mldsa65.length === 1952 && ecdsaP384.length === 97 && ecdsaP384[0] === 0x04, 'signers')
  return {mldsa65, ecdsaP384}
}

export const policyMessage = (policy: Uint8Array) =>
  concat(utf8('pryv.sealed-policy.v1'), Uint8Array.of(0), sha384(policy))

// Both signatures must verify over `message` before the policy bytes are parsed.
export function verifyPolicy(text: string, signers: SignerKeys, now: number): ReleasePolicy {
  const envelope = fields(json(text, 'policy'), ['v', 'policy', 'mldsa65', 'ecdsaP384'], 'policy')
  check(envelope.v === 1, 'policy')
  const policyBytes = fromBase64(envelope.policy as string)
  const message = policyMessage(policyBytes)
  const mldsa = fromBase64(envelope.mldsa65 as string)
  const ecdsa = fromBase64(envelope.ecdsaP384 as string)
  let mldsaValid = false
  try {
    mldsaValid = ml_dsa65.verify(mldsa, message, signers.mldsa65)
  } catch {}
  check(mldsaValid, 'policy signature')
  check(verifyP384(ecdsa, message, signers.ecdsaP384, 'der'), 'policy signature')

  const policy = fields(
    json(decodeUtf8(policyBytes), 'policy'),
    ['type', 'sequence', 'issuedAt', 'expiresAt', 'releases'],
    'policy',
  )
  const {sequence, issuedAt, expiresAt, releases} = policy
  check(policy.type === 'pryv.sealed-policy.v1' && isTime(sequence), 'policy')
  check(isTime(issuedAt) && isTime(expiresAt) && issuedAt <= expiresAt, 'policy')
  check(issuedAt <= now + 300_000, 'policy issuedAt')
  check(expiresAt - issuedAt <= MAX_LIFETIME_MS, 'policy lifetime')
  check(Array.isArray(releases), 'policy')
  const measured = new Set<string>()
  return {
    sequence,
    issuedAt,
    expiresAt,
    sha256: toHex(sha256(policyBytes)),
    releases: releases.map((item) => {
      const release = fields(item, ['epoch', 'pcr0', 'pcr1', 'pcr2', 'pcr8', 'notAfter'], 'policy')
      const pcrs = ['pcr0', 'pcr1', 'pcr2', 'pcr8'].map((key) => release[key])
      check(isHex(release.epoch, 32) && isTime(release.notAfter), 'policy')
      check(
        pcrs.every((pcr) => isHex(pcr, 96)),
        'policy',
      )
      // Every release carries distinct PCRs, so the epoch cannot select between releases.
      check(!measured.has(pcrs.join()), 'policy')
      measured.add(pcrs.join())
      return release as Release
    }),
  }
}

// Selects the validly signed policy with the highest sequence among the candidates (build-time
// copy, fetched copy), even if it has expired; an expired policy approves nothing. Rejects a
// lower sequence than the accepted one, and a different policy with an equal sequence.
export function selectPolicy(
  candidates: Array<string | null | undefined>,
  signers: SignerKeys,
  store: PolicyStore,
  now: number,
): ReleasePolicy {
  let best: ReleasePolicy | null = null
  let failure: unknown = new SealedError('policy')
  // Two candidates with one sequence and different bytes: reject both, approve nothing.
  const digests = new Map<number, string>()
  for (const candidate of candidates) {
    if (!candidate) continue
    let policy: ReleasePolicy
    try {
      policy = verifyPolicy(candidate, signers, now)
    } catch (error) {
      failure = error
      continue
    }
    check((digests.get(policy.sequence) ?? policy.sha256) === policy.sha256, 'policy conflict')
    digests.set(policy.sequence, policy.sha256)
    if (!best || policy.sequence > best.sequence) best = policy
  }
  if (!best) throw failure
  const accepted = store.load()
  if (accepted) {
    check(best.sequence >= accepted.sequence, 'policy rollback')
    // A legacy record has no digest: its sequence still bounds rollback, and this policy's
    // digest is pinned from now on.
    check(
      best.sequence > accepted.sequence ||
        accepted.sha256 === null ||
        accepted.sha256 === best.sha256,
      'policy conflict',
    )
  }
  store.save({sequence: best.sequence, sha256: best.sha256})
  check(best.expiresAt > now, 'policy expired')
  return best
}
