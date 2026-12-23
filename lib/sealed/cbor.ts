import {check, concat, decodeUtf8, readUint, SealedError, uint, utf8} from './bytes'

export type Cbor =
  | number
  | string
  | boolean
  | null
  | Uint8Array
  | Cbor[]
  | Map<number | string, Cbor>

// Strict decoder for the subset COSE_Sign1 and AWS Nitro documents use: integers, byte and
// text strings, arrays, maps with integer or text keys, false, true and null. Rejects tags,
// floats, indefinite lengths, non-shortest arguments, duplicate map keys and trailing bytes.
// With `openMap` the outermost item, and nothing inside it, may be a map of indefinite length.
export function decodeCbor(data: Uint8Array, openMap = false): Cbor {
  let offset = 0
  const argument = (info: number) => {
    if (info < 24) return info
    check(info <= 27, 'cbor')
    const size = 2 ** (info - 24)
    const value = readUint(data, offset, size as 1 | 2 | 4 | 8)
    offset += size
    check(value >= (size === 1 ? 24 : 2 ** (4 * size)), 'cbor')
    return value
  }
  const item = (depth: number): Cbor => {
    check(depth <= 16 && offset < data.length, 'cbor')
    const initial = data[offset++]
    const major = initial >> 5
    if (major === 7) {
      const simple = initial & 31
      check(simple >= 20 && simple <= 22, 'cbor')
      return simple === 22 ? null : simple === 21
    }
    const open = openMap && depth === 0 && initial === 0xbf
    const value = open ? Number.POSITIVE_INFINITY : argument(initial & 31)
    if (major === 0) return value
    if (major === 1) return -1 - value
    if (major === 2 || major === 3) {
      check(value <= data.length - offset, 'cbor')
      const bytes = data.subarray(offset, offset + value)
      offset += value
      return major === 2 ? bytes : decodeUtf8(bytes)
    }
    if (major === 4) {
      check(value <= data.length - offset, 'cbor')
      return Array.from({length: value}, () => item(depth + 1))
    }
    if (major === 5) {
      check(open || value * 2 <= data.length - offset, 'cbor')
      const map = new Map<number | string, Cbor>()
      for (let i = 0; i < value; i++) {
        if (open && data[offset] === 0xff) {
          offset++
          break
        }
        const key = item(depth + 1)
        check((typeof key === 'number' || typeof key === 'string') && !map.has(key), 'cbor')
        map.set(key, item(depth + 1))
      }
      return map
    }
    throw new SealedError('cbor')
  }
  const value = item(0)
  check(offset === data.length, 'cbor')
  return value
}

// Shortest-form encoder for the same subset (Sig_structure and test documents).
export function encodeCbor(value: Cbor): Uint8Array {
  const head = (major: number, n: number) => {
    if (n < 24) return Uint8Array.of((major << 5) | n)
    const size = n < 2 ** 8 ? 1 : n < 2 ** 16 ? 2 : n < 2 ** 32 ? 4 : 8
    return concat(Uint8Array.of((major << 5) | (24 + Math.log2(size))), uint(n, size))
  }
  if (value === null) return Uint8Array.of(0xf6)
  if (typeof value === 'boolean') return Uint8Array.of(value ? 0xf5 : 0xf4)
  if (typeof value === 'number') {
    check(Number.isSafeInteger(value), 'cbor')
    return value >= 0 ? head(0, value) : head(1, -1 - value)
  }
  if (typeof value === 'string') {
    const bytes = utf8(value)
    return concat(head(3, bytes.length), bytes)
  }
  if (value instanceof Uint8Array) return concat(head(2, value.length), value)
  if (Array.isArray(value)) return concat(head(4, value.length), ...value.map(encodeCbor))
  const entries = [...value].flatMap(([key, item]) => [encodeCbor(key), encodeCbor(item)])
  return concat(head(5, value.size), ...entries)
}
