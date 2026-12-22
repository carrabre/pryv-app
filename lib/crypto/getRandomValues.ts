type RandomSource = { getRandomValues(array: any): any };

const PATCHED = Symbol.for('pryv.getRandomValues.subarraySafe');
const INTEGER_ARRAYS = [
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, BigInt64Array, BigUint64Array,
];

/**
 * react-native-quick-crypto 0.7.x, which installNativeCrypto installs as global.crypto, fills
 * a view from the start of its underlying buffer and ignores byteOffset. For any view that does
 * not cover its whole buffer, fill a fresh array with the installed source and copy it in.
 * Validation and the 65536-byte quota stay with the installed source.
 */
export function installSubarraySafeGetRandomValues(target: RandomSource | undefined = globalThis.crypto as RandomSource | undefined) {
  const original = target?.getRandomValues;
  if (!target || typeof original !== 'function' || (original as unknown as Record<symbol, boolean>)[PATCHED]) return;
  const getRandomValues = (array: ArrayBufferView | null) => {
    if (!array || !INTEGER_ARRAYS.some((type) => array instanceof type) ||
        (array.byteOffset === 0 && array.byteLength === array.buffer.byteLength)) {
      return original.call(target, array);
    }
    const fresh = new Uint8Array(array.byteLength);
    original.call(target, fresh);
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(fresh);
    fresh.fill(0);
    return array;
  };
  Object.defineProperty(getRandomValues, PATCHED, { value: true });
  target.getRandomValues = getRandomValues;
}
