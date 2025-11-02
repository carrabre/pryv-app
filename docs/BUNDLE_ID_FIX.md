# Fixing the BUNDLE_UNAUTHORIZED Error

## The Error

You're seeing this error:
```
Failed to get user info: {"message":"BUNDLE_UNAUTHORIZED - Invalid request: 
Unauthorized Bundle ID: com.thirdweb.demo. You can view the restrictions on 
this API key at https://thirdweb.com/create-api-key","code":"UNAUTHORIZED"}
```

## What's Happening?

Your Thirdweb API key has **bundle ID restrictions** enabled. It's configured to only work with specific iOS/Android bundle identifiers. Currently, your app uses the bundle ID `com.thirdweb.demo` (the default from the template), which is **not** authorized in your Thirdweb API key settings.

## Solution Options

You have **two options** to fix this:

### Option 1: Add the Bundle ID to Your Thirdweb API Key (Recommended)

1. Go to [https://thirdweb.com/dashboard/settings/api-keys](https://thirdweb.com/dashboard/settings/api-keys)
2. Find your API key (the one in your `.env` file as `EXPO_PUBLIC_THIRDWEB_CLIENT_ID`)
3. Click on it to edit settings
4. Under "Allowed Bundle IDs" or "Bundle ID Restrictions", add:
   - **iOS**: `com.thirdweb.demo`
   - **Android**: `com.thirdweb.demo`
5. Save the changes
6. Restart your app

### Option 2: Change Your App's Bundle ID to Match Thirdweb

If you already have bundle IDs configured in your Thirdweb API key, update your app to use them:

1. **Check your Thirdweb API key settings** to see what bundle IDs are allowed
2. **Update `app.json`** with your authorized bundle ID:

```json
{
  "expo": {
    "ios": {
      "bundleIdentifier": "com.yourcompany.yourapp"
    },
    "android": {
      "package": "com.yourcompany.yourapp"
    },
    "scheme": "com.yourcompany.yourapp"
  }
}
```

3. **Update the redirectUrl in `app/login.tsx`**:

```typescript
const wallets = [
  inAppWallet({
    auth: {
      options: ['google', 'apple', 'facebook', 'email', 'x', 'telegram', 'passkey'],
      passkeyDomain: 'thirdweb.com',
      redirectUrl: 'com.yourcompany.yourapp://wallet-callback', // Update this!
    },
    // ... rest of config
  }),
];
```

4. **Rebuild your app** (this is required since bundle ID is native config):
```bash
# For iOS
npm run ios:dev

# For Android  
npm run android:dev
```

## Important Notes

- **Bundle ID changes require a rebuild** - you can't just reload JavaScript
- **Use the same bundle ID** for iOS and Android for consistency
- **Don't use the demo bundle ID in production** - create your own (e.g., `com.yourcompany.pryv`)
- After fixing, delete and reinstall the app on your device/simulator to ensure clean state

## Verification

After making changes:

1. Restart the app completely
2. Try to log in again
3. You should no longer see the `BUNDLE_UNAUTHORIZED` error
4. Authentication should proceed normally

## Still Having Issues?

If you continue to see the error:

1. Double-check the bundle ID in `app.json` matches exactly what's in Thirdweb (case-sensitive!)
2. Make sure you saved the Thirdweb API key settings
3. Clear the app completely and reinstall
4. Check that you're using the correct API key in your `.env` file

