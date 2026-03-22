import { streamNdjson } from '@/utils/ndjson';

jest.mock('@/utils/diagnostics', () => ({
  diagLog: jest.fn(),
}));

describe('streamNdjson transport errors', () => {
  const originalXhr = global.XMLHttpRequest;

  afterEach(() => {
    global.XMLHttpRequest = originalXhr;
  });

  it('marks iOS-style pre-first-byte network failures as recoverable transport errors', async () => {
    class FakeXMLHttpRequest {
      static lastInstance: FakeXMLHttpRequest | null = null;

      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;
      onprogress: (() => void) | null = null;
      onreadystatechange: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      responseType = '';
      responseText = '';
      readyState = 0;
      status = 0;
      statusText = '';

      constructor() {
        FakeXMLHttpRequest.lastInstance = this;
      }

      open() {}

      setRequestHeader() {}

      addEventListener() {}

      abort() {}

      send() {
        setTimeout(() => {
          this.onerror?.();
        }, 0);
      }
    }

    global.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;

    await expect(
      (async () => {
        for await (const _chunk of streamNdjson('https://example.com/prompt')) {
          // no-op
        }
      })()
    ).rejects.toMatchObject({
      name: 'NdjsonTransportError',
      kind: 'network',
      status: 0,
      hadData: false,
      recoverable: true,
    });
  });
});
