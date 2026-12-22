/**
 * API Configuration and Helper Functions
 */

// Private IPv4 ranges (RFC 1918) and link-local, so a development build on a phone can reach a
// dev server on the same network. Production builds never accept HTTP.
const PRIVATE_IPV4 =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})$/;

export function validatedApiBase(value: string | undefined, development: boolean): string | undefined {
  if (!value?.trim()) return undefined;
  const url = new URL(value.trim());
  const loopback = ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(url.hostname);
  const localNetwork = loopback || PRIVATE_IPV4.test(url.hostname);
  if ((url.protocol !== 'https:' && !(development && localNetwork && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS API URL. Development builds also accept HTTP on loopback and private network addresses.');
  }
  return url.toString().replace(/\/+$/, '');
}

export const TEE_ENCLAVE_URL = validatedApiBase(
  process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL,
  typeof __DEV__ !== 'undefined' && __DEV__
);

export const buildTeeEnclaveUrl = (path: string): string | undefined => {
  if (!TEE_ENCLAVE_URL) return undefined;
  const normalizedPath = path.startsWith('/') ? path.slice(1) : path;
  return `${TEE_ENCLAVE_URL}/${normalizedPath}`;
};

// API Endpoints
export const API_ENDPOINTS = {
  prompt: '/prompt',
  piiPreview: '/pii/preview',
  piiApprove: '/pii/approve',
  userHash: '/user-hash',
  user: '/user',
  subscriptionStatus: '/subscription-status',
  chatHistory: '/chat-history',
  chat: '/chat',
  models: '/v1/models',
  waitlist: '/waitlist',
} as const;

// File size limits
// Images are sent inline as base64 data URLs in JSON payloads (PII preview + prompt).
// Server/proxy request-body limits are commonly ~1–2MB; keep this conservative to avoid HTTP 413.
export const MAX_VISION_IMAGE_MB = 1.0;
export const MAX_VISION_IMAGE_BYTES = MAX_VISION_IMAGE_MB * 1024 * 1024;
// The enclave refuses a picture with more pixels before decoding it, however few bytes it has.
export const MAX_VISION_IMAGE_PIXELS = 40_000_000;
export const MAX_VISION_IMAGES = 5;
export const MAX_PDF_MB = 32;
export const MAX_PDF_BYTES = 32 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export const MAX_VIDEO_MB = 100;
export const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024;
export const MAX_VIDEO_FILES = 1;
