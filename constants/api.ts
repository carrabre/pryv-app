/**
 * API Configuration and Helper Functions
 */

export const TEE_ENCLAVE_URL = process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL
  ? process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL.replace(/\/+$/, '')
  : undefined;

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
