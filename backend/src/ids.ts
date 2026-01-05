import crypto from 'node:crypto';

export function generateId(prefix: string) {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function requireRequestId(headers: Record<string, unknown>): string {
  const raw =
    (headers['x-request-id'] as string | undefined) ||
    (headers['X-Request-Id'] as string | undefined) ||
    (headers['x-request-id'.toLowerCase()] as string | undefined);
  const requestId = typeof raw === 'string' && raw.trim() ? raw.trim() : generateId('req');
  return requestId;
}


