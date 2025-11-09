# Password Gate Setup

## Overview

The password gate feature allows you to protect your app with a simple password. When enabled, users must enter the correct password after logging in before they can access the chat interface.

## Quick Start

### 1. Enable Password Gate

Add these environment variables to your `.env` file:

```bash
# Enable password gate
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true

# Set your password (default: pryv2024)
EXPO_PUBLIC_APP_PASSWORD=your_secure_password_here

# Set your Telegram group URL (where users get the password)
EXPO_PUBLIC_TELEGRAM_URL=https://t.me/your_telegram_group
```

### 2. Restart Expo

```bash
npx expo start --clear
```

### 3. Test It Out

1. Log in with your wallet
2. You'll be prompted to enter the password
3. Enter the password you configured
4. You'll be granted access to the chat

## Configuration

### Environment Variables

#### `EXPO_PUBLIC_PASSWORD_GATE_ENABLED`
- **Type:** String (`"true"` or `"false"`)
- **Default:** `false`
- **Description:** Controls whether the password gate is shown after login

```bash
# Enable password gate
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true

# Disable password gate (skip directly to chat)
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=false
```

#### `EXPO_PUBLIC_APP_PASSWORD`
- **Type:** String
- **Default:** `pryv2024`
- **Description:** The password required to access the app

```bash
# Custom password
EXPO_PUBLIC_APP_PASSWORD=mySecurePassword123

# Use default password
# (If not set, defaults to: pryv2024)
```

## How It Works

### Authentication Flow

1. **User Login** → User authenticates with wallet (Google, email, passkey)
2. **Password Gate Check** → If `PASSWORD_GATE_ENABLED=true`, redirect to password gate
3. **Password Entry** → User enters password
4. **Validation** → Password is checked against `APP_PASSWORD`
5. **Access Granted** → Password verification is stored for this wallet address
6. **Session-Based Access** → Password is remembered for the current session only
7. **Re-authentication** → When user logs out and back in, password is required again

### Storage

The password verification status is stored in AsyncStorage tied to the wallet address:
```typescript
const PASSWORD_STORAGE_PREFIX = 'pryv_password_verified_';
// Stored as: pryv_password_verified_0x123...abc
```

**Session-Based Verification:**
- Password verification is tied to the current wallet session
- When user logs out, password verification is automatically cleared
- On next login, password is required again
- Different wallet addresses require separate password entries

Once the correct password is entered, the user won't be prompted again unless:
- The user logs out and logs back in
- The wallet address changes
- The app data is cleared
- The app is reinstalled
- AsyncStorage is manually cleared

### Code Implementation

The password gate is implemented in:
- **Screen:** `app/beta-waitlist.tsx` (renamed from waitlist to password gate)
- **Constants:** `constants/api.ts` (exports `PASSWORD_GATE_ENABLED` and `APP_PASSWORD`)
- **Navigation:** `app/_layout.tsx` (handles routing logic)

## Usage Examples

### Example 1: Enable Password Gate with Custom Password

```bash
# .env file
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true
EXPO_PUBLIC_APP_PASSWORD=superSecret2024
```

### Example 2: Disable Password Gate (Open Access)

```bash
# .env file
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=false
```

Users will go directly to chat after login.

### Example 3: Use Default Password

```bash
# .env file
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true
# EXPO_PUBLIC_APP_PASSWORD not set - defaults to "pryv2024"
```

### Example 4: Different Passwords for Different Environments

**Development (.env.development):**
```bash
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=false
```

**Production (.env.production):**
```bash
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true
EXPO_PUBLIC_APP_PASSWORD=productionPassword123
```

## Security Considerations

### ⚠️ Important Security Notes

1. **Client-Side Validation Only**
   - The password is validated on the client side
   - This is NOT a replacement for proper backend authentication
   - Use this for basic access control, not sensitive data protection

2. **Password Visibility**
   - The password is stored in environment variables
   - Anyone with access to your `.env` file can see the password
   - **Never commit your `.env` file to git!**

3. **Storage**
   - Password verification status is stored in AsyncStorage
   - Users can technically clear this to retry passwords
   - Consider this a convenience feature, not a security feature

4. **Production Use**
   - For production apps with sensitive data, implement proper backend authentication
   - Use the password gate as an additional layer, not the only layer

### Best Practices

✅ **DO:**
- Use for basic access control during beta testing
- Change the default password
- Use different passwords for different environments
- Add the password gate as a complementary feature to wallet authentication

❌ **DON'T:**
- Rely on this as your only security measure
- Use for apps handling sensitive user data
- Commit your `.env` file with passwords
- Share passwords publicly

## Troubleshooting

### Password Gate Not Showing

**Problem:** After login, I'm taken directly to chat instead of password gate.

**Solution:**
1. Check that `EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true` in your `.env`
2. Restart Expo with cache clear: `npx expo start --clear`
3. Verify the environment variable is loading:
   ```typescript
   console.log('Password gate enabled:', PASSWORD_GATE_ENABLED);
   ```

### Wrong Password Entered

**Problem:** I entered the wrong password and now I'm stuck.

**Solution:**
1. Clear the app data on your device
2. Or reinstall the app
3. Or clear AsyncStorage programmatically:
   ```typescript
   import AsyncStorage from '@react-native-async-storage/async-storage';
   await AsyncStorage.removeItem('pryv_password_verified');
   ```

### Forgot Password

**Problem:** I forgot my password!

**Solution:**
- Check your `.env` file for the `EXPO_PUBLIC_APP_PASSWORD` value
- If not set, the default password is `pryv2024`

### Password Not Working

**Problem:** I'm entering the correct password but it's not working.

**Solution:**
1. Check for typos in your `.env` file
2. Ensure there are no trailing spaces
3. Check that you restarted Expo after changing `.env`
4. Verify the password in code:
   ```typescript
   import { APP_PASSWORD } from '@/constants/api';
   console.log('Expected password:', APP_PASSWORD);
   ```

## Resetting Password Access

### Option 1: Log Out (Easiest)

Simply log out of the app and log back in. Password verification is automatically cleared on logout.

**How to log out:**
- Go to Settings/Manage page
- Tap "Disconnect Wallet" or "Sign Out"
- On next login, password will be required again

### Option 2: Clear App Data

**iOS:**
1. Long press the app icon
2. Remove app
3. Reinstall

**Android:**
1. Settings → Apps → Your App
2. Storage → Clear Data
3. Or uninstall and reinstall

### Option 3: Clear AsyncStorage Programmatically

Add this code temporarily to clear password verification:

```typescript
import AsyncStorage from '@react-native-async-storage/async-storage';

// Clear all password verifications
useEffect(() => {
  AsyncStorage.getAllKeys().then(keys => {
    const passwordKeys = keys.filter(key => key.startsWith('pryv_password_verified_'));
    AsyncStorage.multiRemove(passwordKeys);
  });
}, []);
```

## Customization

### Changing the Password Screen UI

The password gate screen is located at `app/beta-waitlist.tsx`. You can customize:
- Title and subtitle text
- Logo size and styling
- Input field appearance
- Button text
- Error messages

### Example Customization

```typescript
// app/beta-waitlist.tsx

// Change the title
<Text style={[styles.title, { color: brandBlue }]}>
  🔒 Private Access
</Text>

// Change the subtitle
<Text style={[styles.subtitle, { color: text }]}>
  Beta testers only
</Text>

// Change the message
<Text style={[styles.message, { color: text }]}>
  This app is currently in private beta. Please enter your access code.
</Text>
```

## API Reference

### Constants

```typescript
import { PASSWORD_GATE_ENABLED, APP_PASSWORD } from '@/constants/api';

// Check if password gate is enabled
if (PASSWORD_GATE_ENABLED) {
  console.log('Password gate is active');
}

// Get the configured password (for debugging only!)
console.log('Password:', APP_PASSWORD);
```

### Storage Key

```typescript
const PASSWORD_STORAGE_KEY = 'pryv_password_verified';

// Check verification status
import AsyncStorage from '@react-native-async-storage/async-storage';
const isVerified = await AsyncStorage.getItem(PASSWORD_STORAGE_KEY);

// Clear verification
await AsyncStorage.removeItem(PASSWORD_STORAGE_KEY);

// Set verification
await AsyncStorage.setItem(PASSWORD_STORAGE_KEY, 'true');
```

## Migration from Waitlist

If you were previously using the waitlist feature, the password gate replaces it:

### Old (Waitlist):
```bash
EXPO_PUBLIC_WAITLIST_ENABLED=true
```

### New (Password Gate):
```bash
EXPO_PUBLIC_PASSWORD_GATE_ENABLED=true
EXPO_PUBLIC_APP_PASSWORD=pryv2024
```

The screen file `app/beta-waitlist.tsx` has been repurposed for the password gate, but the route name remains the same for backward compatibility.

## Related Documentation

- [Environment Variables](./ENVIRONMENT_VARIABLES.md) - Complete environment variable reference
- [Setup Guide](./SETUP.md) - Initial setup instructions
- [Development Guide](./DEVELOPMENT.md) - Development workflow

## Support

If you encounter issues:
1. Check the [Troubleshooting](#troubleshooting) section above
2. Review the [Environment Variables](./ENVIRONMENT_VARIABLES.md) documentation
3. Ensure you've restarted Expo after changing environment variables

