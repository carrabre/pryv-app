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
  userHash: '/user-hash',
  user: '/user',
  subscriptionStatus: '/subscription-status',
  chatHistory: '/chat-history',
  chat: '/chat',
  waitlist: '/waitlist',
} as const;

// File size limits
export const MAX_VISION_IMAGE_MB = 1.5;
export const MAX_VISION_IMAGE_BYTES = 1.5 * 1024 * 1024;
export const MAX_VISION_IMAGES = 5;
export const MAX_PDF_MB = 32;
export const MAX_PDF_BYTES = 32 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
