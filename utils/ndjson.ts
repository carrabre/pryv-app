/**
 * NDJSON Streaming Utilities
 * Handles newline-delimited JSON streaming from the backend
 * Uses XMLHttpRequest for React Native compatibility
 */

import { diagLog } from '@/utils/diagnostics';

export interface NdjsonStreamMeta {
  requestId?: string;
}

export interface NdjsonHttpError extends Error {
  name: 'NdjsonHttpError';
  status: number;
  statusText: string;
  responseText: string;
  code?: string;
  subscriptionRequired?: boolean;
  uiState?: string;
}

export interface NdjsonTransportError extends Error {
  name: 'NdjsonTransportError';
  kind: 'network' | 'timeout';
  status: number;
  statusText: string;
  responseTextLength: number;
  hadData: boolean;
  recoverable: boolean;
}

const buildHttpError = (status: number, statusText: string, responseText: string): NdjsonHttpError => {
  const error = new Error(`HTTP ${status}: ${statusText}`) as NdjsonHttpError;
  error.name = 'NdjsonHttpError';
  error.status = status;
  error.statusText = statusText;
  error.responseText = responseText;

  try {
    const payload = JSON.parse(responseText || '{}') as any;
    if (typeof payload?.code === 'string') {
      error.code = payload.code;
    }
    if (typeof payload?.subscription_required === 'boolean') {
      error.subscriptionRequired = payload.subscription_required;
    }
    if (typeof payload?.ui_state === 'string') {
      error.uiState = payload.ui_state;
    }
  } catch {
    // Keep raw HTTP error shape when body isn't JSON.
  }

  return error;
};

const buildTransportError = ({
  message,
  kind,
  xhr,
  hadData,
}: {
  message: string;
  kind: NdjsonTransportError['kind'];
  xhr: XMLHttpRequest;
  hadData: boolean;
}): NdjsonTransportError => {
  const error = new Error(message) as NdjsonTransportError;
  error.name = 'NdjsonTransportError';
  error.kind = kind;
  error.status = xhr.status;
  error.statusText = xhr.statusText;
  error.responseTextLength =
    typeof xhr.responseText === 'string' ? xhr.responseText.length : 0;
  error.hadData = hadData;
  error.recoverable = kind === 'network' && xhr.status === 0 && !hadData;
  return error;
};

export const isRecoverableNdjsonTransportError = (
  error: unknown
): error is NdjsonTransportError =>
  Boolean(
    error &&
      typeof error === 'object' &&
      (error as NdjsonTransportError).name === 'NdjsonTransportError' &&
      (error as NdjsonTransportError).recoverable === true
  );

export async function* streamNdjson(
  url: string,
  init?: RequestInit,
  meta: NdjsonStreamMeta = {}
): AsyncGenerator<{ [key: string]: any }> {
  // Create a promise-based queue to yield chunks as they arrive
  const queue: Array<{ [key: string]: any } | Error | null> = [];
  let resolveNext: (() => void) | null = null;
  let buffer = '';
  let multiLineBuffer = ''; // Buffer for multi-line JSON objects
  const requestStartedAt = Date.now();
  const CHUNK_GAP_LOG_MS = 800;
  const LARGE_CHUNK_LOG_BYTES = 2048;
  let lastChunkAt = requestStartedAt;
  let chunkCount = 0;
  let loggedFirstChunk = false;

  const xhr = new XMLHttpRequest();
  
  xhr.open(init?.method || 'GET', url, true);
  xhr.responseType = 'text';

  try {
    const u = new URL(url);
    void diagLog('ndjson.open', {
      requestId: meta.requestId,
      method: init?.method || 'GET',
      host: u.host,
      path: u.pathname,
    });
  } catch {
    void diagLog('ndjson.open', {
      requestId: meta.requestId,
      method: init?.method || 'GET',
      url: typeof url === 'string' ? url.split('?')[0] : String(url),
    });
  }
  
  // Set headers
  if (init?.headers) {
    const headers = init.headers as Record<string, string>;
    Object.entries(headers).forEach(([key, value]) => {
      xhr.setRequestHeader(key, value);
    });
  }

  let lastProcessedIndex = 0;
  let lastDataTime = Date.now();
  let timeoutCheckInterval: ReturnType<typeof setInterval> | null = null;
  let streamEnded = false;
  let dataStarted = false; // Track if we've received any data yet

  // Inactivity timeout - only applies AFTER data starts flowing
  // This allows unlimited time for backend processing (web search, etc.)
  // but detects streams that start then stall
  // Increased to 180s to handle web searches that can take 60-120s
  const INACTIVITY_TIMEOUT = 180000;
  
  const startInactivityTimer = () => {
    if (timeoutCheckInterval) return; // Already started
    
    timeoutCheckInterval = setInterval(() => {
      if (streamEnded) return;
      
      const timeSinceLastData = Date.now() - lastDataTime;
      if (timeSinceLastData >= INACTIVITY_TIMEOUT) {
        streamEnded = true;
        if (timeoutCheckInterval) {
          clearInterval(timeoutCheckInterval);
          timeoutCheckInterval = null;
        }
        queue.push(null); // Signal end of stream
        if (resolveNext) {
          resolveNext();
          resolveNext = null;
        }
      }
    }, 500);
  };

  const consumeIncomingText = () => {
    const responseText = xhr.responseText || '';
    const newText = responseText.substring(lastProcessedIndex);
    lastProcessedIndex = responseText.length;

    if (!newText) return;

    const now = Date.now();
    const msSinceLastChunk = now - lastChunkAt;
    lastChunkAt = now;
    chunkCount += 1;

    // Start the inactivity timer on first data received
    if (!dataStarted) {
      dataStarted = true;
      startInactivityTimer();
    }

    // Reset inactivity timer
    lastDataTime = Date.now();

    buffer += newText;

    // Split by newlines to get individual JSON lines
    const lines = buffer.split('\n');

    // Keep the last incomplete line in the buffer
    buffer = lines.pop() || '';
    const completeLineCount = lines.length;

    if (!loggedFirstChunk) {
      loggedFirstChunk = true;
      void diagLog('ndjson.first_chunk', {
        requestId: meta.requestId,
        msSinceStart: now - requestStartedAt,
        bytes: newText.length,
        lines: completeLineCount,
      });
    }

    if (msSinceLastChunk >= CHUNK_GAP_LOG_MS) {
      void diagLog('ndjson.chunk_gap', {
        requestId: meta.requestId,
        ms: msSinceLastChunk,
        bytes: newText.length,
        lines: completeLineCount,
        chunkCount,
      });
    } else if (newText.length >= LARGE_CHUNK_LOG_BYTES) {
      void diagLog('ndjson.large_chunk', {
        requestId: meta.requestId,
        bytes: newText.length,
        lines: completeLineCount,
        chunkCount,
      });
    }

    // Process each complete line
    for (const line of lines) {
      if (!line.trim()) continue; // Skip empty lines

      try {
        // Try to parse the line as a single-line JSON object
        const parsed = JSON.parse(line);

        // If we had accumulated multi-line buffer, it was incomplete
        if (multiLineBuffer) {
          multiLineBuffer = '';
        }

        queue.push(parsed);
        if (resolveNext) {
          resolveNext();
          resolveNext = null;
        }
      } catch (e) {
        // Failed to parse as single-line JSON, might be part of multi-line JSON
        multiLineBuffer += (multiLineBuffer ? '\n' : '') + line;

        // Try to parse the accumulated multi-line buffer
        try {
          const parsed = JSON.parse(multiLineBuffer);
          multiLineBuffer = ''; // Clear buffer on success
          queue.push(parsed);
          if (resolveNext) {
            resolveNext();
            resolveNext = null;
          }
        } catch (multiLineError) {
          // Still incomplete, keep accumulating
          // Only log if buffer is getting suspiciously large (>10KB)
          if (multiLineBuffer.length > 10000) {
            multiLineBuffer = ''; // Reset to prevent memory issues
          }
        }
      }
    }
  };

  xhr.onprogress = consumeIncomingText;
  xhr.onreadystatechange = () => {
    if (xhr.readyState === 3 || xhr.readyState === 4) {
      consumeIncomingText();
    }
  };

  xhr.onload = () => {
    // Clear timeout interval
    if (timeoutCheckInterval) {
      clearInterval(timeoutCheckInterval);
      timeoutCheckInterval = null;
    }
    streamEnded = true;

    void diagLog('ndjson.status', {
      requestId: meta.requestId,
      status: xhr.status,
      statusText: xhr.statusText,
      responseTextLength: typeof xhr.responseText === 'string' ? xhr.responseText.length : 0,
      hadData: dataStarted,
    });

    if (xhr.status < 200 || xhr.status >= 300) {
      const error = buildHttpError(xhr.status, xhr.statusText, xhr.responseText || '');
      queue.push(error);
      if (resolveNext) {
        resolveNext();
        resolveNext = null;
      }
      return;
    }

    // Check if we actually received any data
    if (xhr.responseText.length === 0 && lastProcessedIndex === 0) {
      const error = new Error('Empty response from server');
      queue.push(error);
      if (resolveNext) {
        resolveNext();
        resolveNext = null;
      }
      return;
    }

    // Process any remaining buffer
    if (buffer.trim()) {
      try {
        const parsed = JSON.parse(buffer.trim());
        queue.push(parsed);
      } catch (e) {
      }
    }

    // Process any remaining multi-line buffer
    if (multiLineBuffer.trim()) {
      try {
        const parsed = JSON.parse(multiLineBuffer.trim());
        queue.push(parsed);
      } catch (e) {
      }
    }

    queue.push(null); // Signal end of stream
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  xhr.onerror = () => {
    const error = buildTransportError({
      message: 'Network request failed',
      kind: 'network',
      xhr,
      hadData: dataStarted,
    });
    
    // Clear timeout interval
    if (timeoutCheckInterval) {
      clearInterval(timeoutCheckInterval);
      timeoutCheckInterval = null;
    }
    streamEnded = true;

    void diagLog('ndjson.error', {
      requestId: meta.requestId,
      kind: 'onerror',
      status: xhr.status,
      statusText: xhr.statusText,
      responseTextLength: typeof xhr.responseText === 'string' ? xhr.responseText.length : 0,
      hadData: dataStarted,
    });
    
    queue.push(error);
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  xhr.ontimeout = () => {
    const error = buildTransportError({
      message: 'Request timeout',
      kind: 'timeout',
      xhr,
      hadData: dataStarted,
    });
    
    // Clear timeout interval
    if (timeoutCheckInterval) {
      clearInterval(timeoutCheckInterval);
      timeoutCheckInterval = null;
    }
    streamEnded = true;

    void diagLog('ndjson.error', {
      requestId: meta.requestId,
      kind: 'ontimeout',
      status: xhr.status,
      statusText: xhr.statusText,
      responseTextLength: typeof xhr.responseText === 'string' ? xhr.responseText.length : 0,
      hadData: dataStarted,
    });
    
    queue.push(error);
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  // Handle abort signal
  if (init?.signal) {
    init.signal.addEventListener('abort', () => {
      if (streamEnded) return; // idempotent
      xhr.abort();
      
      // Clear timeout interval
      if (timeoutCheckInterval) {
        clearInterval(timeoutCheckInterval);
        timeoutCheckInterval = null;
      }
      streamEnded = true;

      // Surface abort to consumers so they can treat it as an expected "user stopped" case.
      // (If we just end the stream normally, callers may mistakenly finalize partial output.)
      const abortError = new Error('Request aborted');
      (abortError as any).name = 'AbortError';

      void diagLog('ndjson.abort', {
        requestId: meta.requestId,
        status: xhr.status,
        statusText: xhr.statusText,
        responseTextLength: typeof xhr.responseText === 'string' ? xhr.responseText.length : 0,
        hadData: dataStarted,
      });
      queue.push(abortError);
      if (resolveNext) {
        resolveNext();
        resolveNext = null;
      }
    });
  }

  xhr.send(init?.body as any);

  // Yield items from queue as they arrive
  while (true) {
    // Wait if queue is empty
    if (queue.length === 0) {
      await new Promise<void>(r => { resolveNext = r; });
    }

    const item = queue.shift();
    
    if (item === null) {
      // End of stream
      break;
    }
    
    if (item instanceof Error) {
      throw item;
    }
    
    if (item) {
      yield item;
    }
  }
}
