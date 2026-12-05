/**
 * API Configuration and Helper Functions
 */

export function validatedApiBase(value: string | undefined, development: boolean): string | undefined {
  if (!value?.trim()) return undefined;
  const url = new URL(value.trim());
  const loopback = ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(development && loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS API URL. Local development also supports loopback HTTP.');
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
export const MAX_VISION_IMAGES = 5;
export const MAX_PDF_MB = 32;
export const MAX_PDF_BYTES = 32 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export const MAX_VIDEO_MB = 100;
export const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024;
export const MAX_VIDEO_FILES = 1;
