/**
 * NDJSON Streaming Utilities
 * Handles newline-delimited JSON streaming from the backend
 * Uses XMLHttpRequest for React Native compatibility
 */

export async function* streamNdjson(
  url: string,
  init?: RequestInit
): AsyncGenerator<{ [key: string]: any }> {
  console.log('🌐 [NDJSON] Fetching:', url);

  // Create a promise-based queue to yield chunks as they arrive
  const queue: Array<{ [key: string]: any } | Error | null> = [];
  let resolveNext: (() => void) | null = null;
  let buffer = '';
  let requestStarted = false;

  const xhr = new XMLHttpRequest();
  
  xhr.open(init?.method || 'GET', url, true);
  
  // Set headers
  if (init?.headers) {
    const headers = init.headers as Record<string, string>;
    Object.entries(headers).forEach(([key, value]) => {
      xhr.setRequestHeader(key, value);
    });
  }

  let lastProcessedIndex = 0;

  xhr.onprogress = () => {
    const newText = xhr.responseText.substring(lastProcessedIndex);
    lastProcessedIndex = xhr.responseText.length;
    
    if (!newText) return;

    console.log(`📦 [NDJSON] Chunk received, size: ${newText.length} bytes`);
    buffer += newText;
    
    const lines = buffer.split('\n');
    // Keep the last incomplete line in buffer
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (line.trim()) {
        try {
          const parsed = JSON.parse(line);
          console.log('📝 [NDJSON] Parsed line:', parsed);
          queue.push(parsed);
          if (resolveNext) {
            resolveNext();
            resolveNext = null;
          }
        } catch (e) {
          console.error('❌ [NDJSON] Failed to parse line:', line, e);
        }
      }
    }
  };

  xhr.onload = () => {
    console.log('📡 [NDJSON] Response received:', {
      status: xhr.status,
      statusText: xhr.statusText,
      responseLength: xhr.responseText.length,
    });

    if (xhr.status < 200 || xhr.status >= 300) {
      const error = new Error(`HTTP ${xhr.status}: ${xhr.statusText}`);
      console.error('❌ [NDJSON] HTTP Error:', xhr.status, xhr.statusText);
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
        const parsed = JSON.parse(buffer);
        queue.push(parsed);
      } catch (e) {
        console.error('Failed to parse final NDJSON:', buffer, e);
      }
    }

    console.log('🏁 [NDJSON] Stream ended');
    queue.push(null); // Signal end of stream
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  xhr.onerror = () => {
    const error = new Error('Network request failed');
    console.error('❌ [NDJSON] Network error');
    queue.push(error);
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  xhr.ontimeout = () => {
    const error = new Error('Request timeout');
    console.error('❌ [NDJSON] Timeout');
    queue.push(error);
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  // Handle abort signal
  if (init?.signal) {
    init.signal.addEventListener('abort', () => {
      xhr.abort();
      queue.push(null);
      if (resolveNext) {
        resolveNext();
        resolveNext = null;
      }
    });
  }

  console.log('✅ [NDJSON] Starting XMLHttpRequest stream...');
  xhr.send(init?.body as string | undefined);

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

