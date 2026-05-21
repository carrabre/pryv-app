import { streamNdjson } from '@/utils/ndjson';

describe('streamNdjson transport errors', () => {
  const originalXhr = global.XMLHttpRequest;

  afterEach(() => {
    jest.useRealTimers();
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

  it('yields parsed chunks from onprogress before the request fully loads', async () => {
    jest.useFakeTimers();
    let loadFired = false;

    class FakeXMLHttpRequest {
      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;
      onprogress: (() => void) | null = null;
      onreadystatechange: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      responseType = '';
      responseText = '';
      readyState = 0;
      status = 200;
      statusText = 'OK';

      open() {}

      setRequestHeader() {}

      addEventListener() {}

      abort() {}

      send() {
        setTimeout(() => {
          this.readyState = 3;
          this.responseText = '{"w":["Hello"]}\n';
          this.onprogress?.();
          this.onreadystatechange?.();
        }, 0);

        setTimeout(() => {
          this.readyState = 4;
          this.responseText += '{"complete":true}\n';
          loadFired = true;
          this.onreadystatechange?.();
          this.onload?.();
        }, 25);
      }
    }

    global.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;

    const iterator = streamNdjson('https://example.com/prompt');
    const firstChunkPromise = iterator.next();

    jest.advanceTimersByTime(0);
    await Promise.resolve();

    await expect(firstChunkPromise).resolves.toEqual({
      done: false,
      value: { w: ['Hello'] },
    });
    expect(loadFired).toBe(false);

    jest.advanceTimersByTime(25);
    await Promise.resolve();

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { complete: true },
    });
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });
  });

  it('preserves backend error details on non-OK HTTP responses', async () => {
    class FakeXMLHttpRequest {
      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;
      onprogress: (() => void) | null = null;
      onreadystatechange: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      responseType = '';
      responseText = JSON.stringify({
        error: {
          code: 'UPSTREAM_GENERATION_FAILED',
          message: 'Unsupported reasoning effort',
          requestId: 'req_123',
          jobId: 'job_123',
        },
      });
      readyState = 4;
      status = 500;
      statusText = 'Internal Server Error';

      open() {}

      setRequestHeader() {}

      addEventListener() {}

      abort() {}

      send() {
        setTimeout(() => {
          this.onload?.();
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
      name: 'NdjsonHttpError',
      status: 500,
      statusCode: 500,
      code: 'UPSTREAM_GENERATION_FAILED',
      rawMessage: 'Unsupported reasoning effort',
      requestId: 'req_123',
      jobId: 'job_123',
    });
  });
});
