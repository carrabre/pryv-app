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

#### `EXPO_PUBLIC_APP_SCHEME`
- **Required:** No
- **Type:** String
- **Default:** `pryvapp`
- **Description:** Custom URL scheme for deep linking (used for Stripe payment redirects and other navigation)
- **Example:** `EXPO_PUBLIC_APP_SCHEME=pryvapp`
- **Note:** This should match the `scheme` value in `app.json`. Used for constructing deep links like `pryvapp://payment/success`

## Optional Variables (Feature Flags)

### Password Gate Feature

#### `EXPO_PUBLIC_PASSWORD_GATE_ENABLED`
- **Required:** No
- **Type:** String (`"true"` or `"false"`)
- **Default:** `false`
- **Description:** Controls whether the password gate screen is shown after login
- **Values:**
  - `"true"` - Show password gate screen after login (requires entering password)
  - `"false"` - Skip password gate and go directly to chat after login
- **Example:** `EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true`

#### `EXPO_PUBLIC_APP_PASSWORD`
- **Required:** No (has default)
- **Type:** String
- **Default:** `pryv2024`
- **Description:** The password required to access the app when password gate is enabled
- **Example:** `EXPO_PUBLIC_APP_PASSWORD=mySecurePassword123`

#### `EXPO_PUBLIC_TELEGRAM_URL`
- **Required:** No (has default)
- **Type:** String (URL)
- **Default:** `https://t.me/your_telegram_group`
- **Description:** Telegram group/channel URL where users can get the access password
- **Example:** `EXPO_PUBLIC_TELEGRAM_URL=https://t.me/pryvchat`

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

# App URL Scheme for Deep Linking
# Used for Stripe payment redirects and other navigation
# Should match the "scheme" value in app.json
EXPO_PUBLIC_APP_SCHEME=pryvapp

# ============================================
# OPTIONAL FEATURE FLAGS
# ============================================

# Password Gate Feature
# Set to "true" to enable the password gate screen after login
# Set to "false" to skip password gate and go directly to chat after login
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=false

# App Password (used when password gate is enabled)
# Default: pryv2024
EXPO_PUBLIC_APP_PASSWORD=pryv2024

# Telegram URL (where users can get the password)
# Replace with your actual Telegram group/channel URL
EXPO_PUBLIC_TELEGRAM_URL=https://t.me/your_telegram_group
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
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-actual-backend.com
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=false
EXPO_PUBLIC_APP_PASSWORD=pryv2024
EXPO_PUBLIC_TELEGRAM_URL=https://t.me/your_telegram_group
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
const waitlistEnabled = process.env.EXPO_PUBLIC_WAITLIST_ENABLED === 'true';
```

### Using Constants

For better type safety and reusability, use the constants defined in `constants/api.ts`:

```typescript
import { TEE_ENCLAVE_URL, buildTeeEnclaveUrl, PASSWORD_GATE_ENABLED, APP_PASSWORD } from '@/constants/api';

// Check if backend URL is configured
if (!TEE_ENCLAVE_URL) {
  console.error('Backend URL not configured');
}

// Build API URL
const url = buildTeeEnclaveUrl('/chat-history');

// Check feature flags
if (PASSWORD_GATE_ENABLED) {
  console.log('Password gate feature is enabled');
  console.log('Password:', APP_PASSWORD);
}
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

### Password gate not working

If the password gate screen isn't showing:

1. **Check the flag** - Ensure `EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true` if you want it enabled
2. **Verify password** - Make sure `EXPO_PUBLIC_APP_PASSWORD` is set to your desired password
3. **Clear storage** - If you previously entered the wrong password, clear the app's storage or reinstall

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
        "EXPO_PUBLIC_TEE_ENCLAVE_URL": "https://api.pryv.com"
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

