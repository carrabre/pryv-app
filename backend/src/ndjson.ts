import type { Response } from 'express';

export function setNdjsonHeaders(res: Response) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.socket?.setNoDelay(true);
}

export function writeNdjson(res: Response, obj: unknown) {
  res.write(`${JSON.stringify(obj)}\n`);
}

