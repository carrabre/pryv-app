# Custom Bundle ID Setup Guide

## ✅ What I Changed

Your app now uses the custom bundle ID: **`com.pryv.chat`**

### Files Updated:

1. **`app.json`**
   - App name: "Pryv Chat"
   - iOS bundle identifier: `com.pryv.chat`
   - Android package: `com.pryv.chat`
   - Scheme: `com.pryv.chat`

2. **`app/login.tsx`**
   - Redirect URL: `com.pryv.chat://wallet-callback`

## 🔧 What You Need to Do Next

### Step 1: Update Thirdweb API Key

Go to your Thirdweb dashboard and add the **new** bundle ID:

1. Visit: https://thirdweb.com/dashboard/settings/api-keys
2. Click on your API key
3. Under "Allowed Bundle IDs", add:
   - **iOS**: `com.pryv.chat`
   - **Android**: `com.pryv.chat`
4. **Remove** `com.thirdweb.demo` (if you added it earlier)
5. Save changes

### Step 2: Rebuild Your App

Since bundle ID is **native configuration**, you need to rebuild (not just reload):

```bash
# Clean previous build
rm -rf ios android .expo

# Rebuild for iOS
npm run ios:dev

# OR rebuild for Android
npm run android:dev
```

**Important:** Just reloading JavaScript won't work - you MUST rebuild the native app!

### Step 3: Test

After rebuilding:
1. The app should launch with your new bundle ID
2. Try logging in - the `BUNDLE_UNAUTHORIZED` error should be gone
3. Authentication should work smoothly

## 🎨 Want a Different Bundle ID?

If you want to use something else (like `com.yourcompany.pryv`), update these:

1. **`app.json`** - Change in 4 places:
   - `expo.name` - The app display name
   - `expo.slug` - URL-friendly name
   - `expo.scheme` - Deep linking scheme
   - `expo.ios.bundleIdentifier` - iOS identifier
   - `expo.android.package` - Android identifier

2. **`app/login.tsx`** - Update `redirectUrl`:
   ```typescript
   redirectUrl: 'YOUR_BUNDLE_ID://wallet-callback'
   ```

3. **Thirdweb Dashboard** - Add your new bundle ID to allowed list

4. **Rebuild** the app

## 📱 Bundle ID Best Practices

- Use reverse domain notation: `com.company.appname`
- Keep it lowercase
- No special characters (except dots)
- Make it unique (especially for App Store/Play Store)
- For Pryv, examples:
  - `com.pryv.chat`
  - `com.pryv.mobile`
  - `com.pryv.app`

## ❓ Why This Matters

- **App Store/Play Store**: Must be unique globally
- **Deep Linking**: Used for OAuth callbacks and universal links
- **Thirdweb Security**: API keys can restrict which apps can use them
- **Professional**: Shows it's your app, not a demo

## 🚨 Common Mistakes

❌ **Don't** just reload JavaScript - won't apply bundle ID changes
❌ **Don't** forget to update Thirdweb dashboard
❌ **Don't** use spaces or uppercase in bundle IDs
❌ **Don't** use `com.thirdweb.demo` in production

✅ **Do** rebuild after changing bundle ID
✅ **Do** update all three places (app.json, login.tsx, Thirdweb)
✅ **Do** use your own domain/company name
✅ **Do** keep it consistent across iOS and Android

## Need Help?

If you see errors after rebuilding:
1. Make sure bundle ID matches exactly in Thirdweb (case-sensitive!)
2. Try deleting the app from simulator/device and reinstalling
3. Clear cache: `npx expo start --clear`
4. Check that your `.env` has the correct `EXPO_PUBLIC_THIRDWEB_CLIENT_ID`

