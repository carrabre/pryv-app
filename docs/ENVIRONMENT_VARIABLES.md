# Environment Variables

## Overview

This document lists all environment variables required to run the PryvChat mobile application. Create a `.env` file in the root directory with these variables.

## Required Variables

### Thirdweb Configuration

#### `EXPO_PUBLIC_THIRDWEB_CLIENT_ID`
- **Required:** Yes
- **Type:** String
- **Description:** Your Thirdweb client ID for wallet authentication
- **Where to get it:** [Thirdweb Dashboard](https://thirdweb.com/dashboard)
- **Example:** `EXPO_PUBLIC_THIRDWEB_CLIENT_ID=abc123def456`

### Backend API Configuration

#### `EXPO_PUBLIC_TEE_ENCLAVE_URL`
- **Required:** Yes
- **Type:** String (URL)
- **Description:** Base URL for the TEE (Trusted Execution Environment) backend API
- **Example:** `EXPO_PUBLIC_TEE_ENCLAVE_URL=https://api.pryv.com`
- **Note:** Do not include a trailing slash
- **Apple IAP note:** For iOS purchase verification and restore flows, use a public Apple-enabled backend. Use `https://dev.pryv.ai` for Sandbox/local/TestFlight and `https://api.pryv.ai` for Production. Loopback or LAN URLs are intentionally blocked by the Apple subscription hook.

#### `EXPO_PUBLIC_APPLE_IAP_ENABLED`
- **Required:** No
- **Type:** Boolean string (`true`/`false`)
- **Default:** `true`
- **Description:** Enables native Apple IAP on iOS. Set to `false` only if you need to force Stripe or hide Apple billing while App Store Connect products are not ready.
- **Example:** `EXPO_PUBLIC_APPLE_IAP_ENABLED=true`

#### `EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT`
- **Required:** No
- **Type:** `Sandbox` or `Production`
- **Default:** `Sandbox` when unset
- **Description:** Controls which Apple environment the app sends to `/apple-iap/verify`. Use `Sandbox` for development and TestFlight builds, and `Production` for App Store release builds. Set this explicitly for any release-style iOS build so billing cannot silently drift to the wrong verification environment.
- **Example:** `EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT=Sandbox`

#### `EXPO_PUBLIC_APP_SCHEME`
- **Required:** No
- **Type:** String
- **Default:** `pryvapp`
- **Description:** Custom URL scheme for deep linking (used for Stripe payment redirects and other navigation)
- **Example:** `EXPO_PUBLIC_APP_SCHEME=pryvapp`
- **Note:** This should match the `scheme` value in `app.json`. Used for constructing deep links like `pryvapp://payment/success`

### Speech-to-Text (Optional)

#### `EXPO_PUBLIC_ASR_MODEL_BASE_URL`
- **Required:** No
- **Type:** String (URL)
- **Default:** `https://huggingface.co/ggerganov/whisper.cpp/resolve/main`
- **Description:** Base URL for native Whisper model download (`ggml-base.bin`)
- **Example:** `EXPO_PUBLIC_ASR_MODEL_BASE_URL=https://cdn.example.com/whisper`

#### `EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL`
- **Required:** No
- **Type:** String (URL)
- **Default:** unset (web uses remote `Xenova/whisper-base`)
- **Description:** Optional local/self-hosted web ASR model path. If set, app expects Transformers.js assets under this base path.
- **Example:** `EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL=https://cdn.example.com/models`

#### `EXPO_PUBLIC_ASR_WEB_MODEL_ID`
- **Required:** No
- **Type:** String
- **Default:** `Xenova/whisper-base`
- **Description:** Model ID used by web transcription engine.
- **Example:** `EXPO_PUBLIC_ASR_WEB_MODEL_ID=Xenova/whisper-base`

#### `EXPO_PUBLIC_ASR_PRELOAD_ON_START`
- **Required:** No
- **Type:** Boolean string (`true`/`false`)
- **Default:** `true`
- **Description:** Enables automatic ASR model pre-download while app is open (with best-effort retry on foreground/background transitions).
- **Example:** `EXPO_PUBLIC_ASR_PRELOAD_ON_START=true`

## Complete .env Template

Create a `.env` file in your project root with the following template:

```bash
# ============================================
# REQUIRED CONFIGURATION
# ============================================

# Thirdweb Configuration
# Get your client ID from: https://thirdweb.com/dashboard
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_thirdweb_client_id_here

# Backend API Configuration
# URL for the TEE (Trusted Execution Environment) backend
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend-api.com

# Apple billing
# Keep Apple IAP enabled on iOS unless you need to force the Stripe fallback.
EXPO_PUBLIC_APPLE_IAP_ENABLED=true
# Use Sandbox for development/TestFlight, Production for App Store release.
EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT=Sandbox

# App URL Scheme for Deep Linking
# Used for Stripe payment redirects and other navigation
# Should match the "scheme" value in app.json
EXPO_PUBLIC_APP_SCHEME=pryvapp

# Optional: Speech-to-text
# Native model source (ggml-base.bin)
EXPO_PUBLIC_ASR_MODEL_BASE_URL=
# Optional web self-hosted model base URL (leave empty to use remote HF models)
EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL=
EXPO_PUBLIC_ASR_WEB_MODEL_ID=Xenova/whisper-base
# Enable automatic model pre-download on app startup
EXPO_PUBLIC_ASR_PRELOAD_ON_START=true

```

## Setting Up Your Environment

### 1. Create .env file

```bash
cp .env.example .env
# or create manually
touch .env
```

### 2. Add your credentials

Edit `.env` and replace the placeholder values:

```bash
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_actual_client_id
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://dev.pryv.ai
EXPO_PUBLIC_APPLE_IAP_ENABLED=true
EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT=Sandbox
EXPO_PUBLIC_APP_SCHEME=pryvapp
```

### 3. Restart the development server

After changing environment variables, restart Expo:

```bash
# Stop the server (Ctrl+C)
# Clear cache and restart
npx expo start --clear
```

## Usage in Code

### Accessing Environment Variables

```typescript
// In any TypeScript file
const clientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID;
const backendUrl = process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL;
const appleIapEnvironment = process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT;
const appScheme = process.env.EXPO_PUBLIC_APP_SCHEME || 'pryvapp';
```

### Using Constants

For better type safety and reusability, use the constants defined in `constants/api.ts`:

```typescript
import { TEE_ENCLAVE_URL, buildTeeEnclaveUrl } from '@/constants/api';

// Check if backend URL is configured
if (!TEE_ENCLAVE_URL) {

}

// Build API URL
const url = buildTeeEnclaveUrl('/chat-history');
```

## Troubleshooting

### Environment variables not loading

1. **Ensure .env file is in the project root** (same directory as `package.json`)
2. **Check file name** - Must be exactly `.env` (note the leading dot)
3. **Restart Expo** - Environment variables are loaded at startup:
   ```bash
   npx expo start --clear
   ```
4. **Check for typos** - Variable names must match exactly (case-sensitive)
5. **Use EXPO_PUBLIC_ prefix** - Only variables with this prefix are exposed to the app

### "Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID" error

This means the Thirdweb client ID is not set. To fix:

1. Get a client ID from [Thirdweb Dashboard](https://thirdweb.com/dashboard)
2. Add it to your `.env` file:
   ```bash
   EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_client_id_here
   ```
3. Restart Expo

### Backend connection issues

If you see network errors or 404s:

1. **Verify backend URL** - Check that `EXPO_PUBLIC_TEE_ENCLAVE_URL` is correct
2. **Remove trailing slashes** - The URL should not end with `/`
3. **Check network** - Ensure your device/simulator can reach the backend
4. **Use HTTPS in production** - Required for web APIs

## Security Notes

### Do NOT commit .env file

The `.env` file contains sensitive credentials and should **never** be committed to git.

**Already added to `.gitignore`:**
```
.env
.env.local
```

### Use different .env files for different environments

For production, staging, etc., create separate environment files:

```bash
.env.development
.env.staging
.env.production
```

Then load the appropriate file when building:

```bash
# For EAS Build
eas build --profile production
```

Configure in `eas.json`:
```json
{
  "build": {
    "production": {
      "env": {
        "EXPO_PUBLIC_TEE_ENCLAVE_URL": "https://api.pryv.com",
        "EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT": "Production"
      }
    }
  }
}
```

## Related Documentation

- [Setup Guide](./SETUP.md) - Complete setup instructions
- [API Configuration](../constants/api.ts) - API constants and helpers
- [Waitlist Endpoint Spec](./WAITLIST_ENDPOINT_SPEC.md) - Backend implementation guide
- [Development Guide](./DEVELOPMENT.md) - Development workflow

## Need Help?

If you encounter issues:

1. Check the [Debugging Guide](./DEBUGGING_GUIDE.md)
2. Review the [Setup Guide](./SETUP.md)
3. Verify all environment variables are set correctly
4. Ensure the backend is running and accessible
