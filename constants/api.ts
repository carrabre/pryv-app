/**
 * API Configuration and Helper Functions
 */

export const TEE_ENCLAVE_URL = process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL
  ? process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL.replace(/\/+$/, '')
  : undefined;

/**
 * Password Gate Feature Flag
 * Set EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true to enable the password gate screen
 * Set to false or omit to skip directly to chat after login
 */
export const PASSWORD_GATE_ENABLED = process.env.EXPO_PUBLIC_PASSWORD_GATE_ENABLED === 'true';

// DEBUG: Log the password gate status on app start
console.log('🔍 [API CONFIG] EXPO_PUBLIC_PASSWORD_GATE_ENABLED raw value:', process.env.EXPO_PUBLIC_PASSWORD_GATE_ENABLED);
console.log('🔍 [API CONFIG] PASSWORD_GATE_ENABLED resolved to:', PASSWORD_GATE_ENABLED);
console.log('🔍 [API CONFIG] APP_PASSWORD:', process.env.EXPO_PUBLIC_APP_PASSWORD || 'pryv2024 (default)');
console.log('🔍 [API CONFIG] TELEGRAM_URL:', process.env.EXPO_PUBLIC_TELEGRAM_URL || 'https://t.me/your_telegram_group (default)');

/**
 * App Password
 * Set EXPO_PUBLIC_APP_PASSWORD to the password required to access the app
 */
export const APP_PASSWORD = process.env.EXPO_PUBLIC_APP_PASSWORD || 'pryv2024';

/**
 * Telegram Group URL
 * Set EXPO_PUBLIC_TELEGRAM_URL to your Telegram group/channel URL
 */
export const TELEGRAM_URL = process.env.EXPO_PUBLIC_TELEGRAM_URL || 'https://t.me/your_telegram_group';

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
