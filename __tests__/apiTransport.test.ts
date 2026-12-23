import { NativeModules } from 'react-native';
import { validatedApiBase } from '@/constants/api';

describe('Pryv API transport configuration', () => {
  it('accepts HTTPS, and loopback or private network HTTP only in development', () => {
    expect(validatedApiBase('https://api.example.com/base/', false)).toBe('https://api.example.com/base');
    for (const host of ['localhost', '127.0.0.1', '[::1]', '10.0.2.2', '192.168.5.169', '172.16.0.2', '172.31.255.1', '169.254.1.2']) {
      const url = 'http://' + host + ':8787';
      expect(validatedApiBase(url, true)).toBe(url);
      expect(() => validatedApiBase(url, false)).toThrow();
    }
  });

  it.each(['http://api.example.com', 'https://user@api.example.com', 'https://api.example.com/?k=1',
    'https://api.example.com/#k', 'http://localhost.example.com', 'ws://localhost', 'http://172.32.0.1',
    'http://192.168.1.1.example.com', 'http://8.8.8.8'])('rejects unsafe base %s', (url) => {
    expect(() => validatedApiBase(url, true)).toThrow();
  });
});

it('asks no other server whether the phone is online', async () => {
  // As on an iPhone, where the native side cannot say whether the internet works.
  NativeModules.RNCNetInfo.getCurrentState = async () => ({ type: 'wifi', isConnected: true, details: null });
  const request = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true } as Response);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fetchWithErrorHandlers } = require('@/utils/api') as typeof import('@/utils/api');
  await fetchWithErrorHandlers('https://api.example.com/user');
  expect(request.mock.calls.map(([url]) => url)).toEqual(['https://api.example.com/user']);
});
