import { validatedApiBase } from '@/constants/api';

describe('Pryv API transport configuration', () => {
  it('accepts HTTPS and development loopback addresses', () => {
    expect(validatedApiBase('https://api.example.com/base/', false)).toBe('https://api.example.com/base');
    for (const host of ['localhost', '127.0.0.1', '[::1]', '10.0.2.2']) {
      const url = 'http://' + host + ':8787';
      expect(validatedApiBase(url, true)).toBe(url);
      expect(() => validatedApiBase(url, false)).toThrow();
    }
  });

  it.each(['http://api.example.com', 'https://user@api.example.com', 'https://api.example.com/?k=1',
    'https://api.example.com/#k', 'http://localhost.example.com', 'ws://localhost'])('rejects unsafe base %s', (url) => {
    expect(() => validatedApiBase(url, true)).toThrow();
  });
});
