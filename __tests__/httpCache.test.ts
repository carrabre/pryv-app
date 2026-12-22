import { readFileSync } from 'fs';
import path from 'path';

// Native code that no JavaScript test can run. A response on disk would hold answers and personal data.
const source = (name: string) => readFileSync(path.resolve(__dirname, '..', name), 'utf8');

it('keeps no HTTP response on disk, on either system', () => {
  const ios = source('ios/pryv/AppDelegate.swift');
  expect(ios).toMatch(/URLCache\.shared = URLCache\(memoryCapacity: [\d *]+, diskCapacity: 0\)/);
  expect(ios.indexOf('URLCache.shared = ')).toBeLessThan(ios.indexOf('startReactNative('));
  const android = source('plugins/native/PryvHybridTls.kt');
  expect(android).toMatch(/createClientBuilder\(context\)\s*\.cache\(null\)/);
});
