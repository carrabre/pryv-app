import { installSubarraySafeGetRandomValues } from '@/lib/crypto/getRandomValues';

// Mirrors react-native-quick-crypto 0.7.13: getRandomValues -> randomFillSync(view.buffer, 0,
// view.byteLength), so the native fill starts at the buffer, not at the view.
function quickCryptoLike() {
  let counter = 0;
  return {
    getRandomValues<T extends ArrayBufferView | null>(array: T): T {
      const view = array as unknown as ArrayBufferView;
      if (!(view instanceof Uint8Array || view instanceof Uint32Array)) throw new TypeError('Expected an integer array');
      if (view.byteLength > 65536) throw new Error('The requested length exceeds 65,536 bytes');
      const target = new Uint8Array(view.buffer, 0, view.byteLength);
      for (let i = 0; i < target.length; i++) target[i] = (++counter % 255) + 1;
      return array;
    },
  };
}

describe('subarray-safe getRandomValues', () => {
  it('reproduces the upstream bug before the wrapper is installed', () => {
    const crypto = quickCryptoLike();
    const bytes = new Uint8Array(64);
    crypto.getRandomValues(bytes.subarray(32));
    expect(bytes.subarray(0, 32).some(Boolean)).toBe(true);
    expect(bytes.subarray(32).some(Boolean)).toBe(false);
  });

  it('fills exactly the requested view', () => {
    const crypto = quickCryptoLike();
    installSubarraySafeGetRandomValues(crypto);
    const bytes = new Uint8Array(64);
    expect(crypto.getRandomValues(bytes.subarray(32, 48))).toBeInstanceOf(Uint8Array);
    expect(bytes.subarray(0, 32).some(Boolean)).toBe(false);
    expect(bytes.subarray(32, 48).every(Boolean)).toBe(true);
    expect(bytes.subarray(48).some(Boolean)).toBe(false);

    const words = new Uint32Array(8);
    crypto.getRandomValues(words.subarray(4));
    expect(words.subarray(0, 4).some(Boolean)).toBe(false);
    expect(words.subarray(4).every(Boolean)).toBe(true);

    const whole = new Uint8Array(16);
    expect(crypto.getRandomValues(whole)).toBe(whole);
    expect(whole.every(Boolean)).toBe(true);
  });

  it('keeps validation and the quota of the installed source, and installs once', () => {
    const crypto = quickCryptoLike();
    installSubarraySafeGetRandomValues(crypto);
    const wrapped = crypto.getRandomValues;
    installSubarraySafeGetRandomValues(crypto);
    expect(crypto.getRandomValues).toBe(wrapped);
    expect(() => crypto.getRandomValues(new Uint8Array(70000).subarray(1))).toThrow('65,536');
    expect(() => crypto.getRandomValues(new Float32Array(4).subarray(1))).toThrow(TypeError);
  });

  it('leaves a correct platform implementation correct', () => {
    const platform = { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) };
    installSubarraySafeGetRandomValues(platform);
    const bytes = new Uint8Array(64);
    platform.getRandomValues(bytes.subarray(32));
    expect(bytes.subarray(0, 32).some(Boolean)).toBe(false);
    expect(bytes.subarray(32).some(Boolean)).toBe(true);
  });
});
