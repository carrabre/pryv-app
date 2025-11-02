# Fixes Applied

## Invalid Redirect URL Error

### Problem
Getting error: `Invalid redirect URL com.thirdweb.demo://?walletId=inApp` when signing in with Thirdweb wallet.

### Root Causes
1. **Missing redirect URL configuration** - The `inAppWallet` wasn't configured with a proper `redirectUrl`
2. **Native intent handler blocking callbacks** - The `app/+native-intent.tsx` file was redirecting all system links to root, including wallet callbacks

### Fixes Applied

1. **Updated `app/login.tsx`** - Added `redirectUrl` to the wallet configuration:
   ```typescript
   const wallets = [
     inAppWallet({
       auth: {
         options: ['google', 'email', 'passkey'],
         passkeyDomain: 'thirdweb.com',
         redirectUrl: 'com.thirdweb.demo://wallet-callback',  // ✅ Added this
       },
       // ...
     }),
   ];
   ```

2. **Updated `app/+native-intent.tsx`** - Allow wallet callbacks to pass through:
   ```typescript
   export function redirectSystemPath(options: { path: string }) {
     // Allow wallet callbacks to pass through
     if (options.path.includes('wallet-callback') || options.path.includes('walletId')) {
       return options.path;
     }
     // redirect all other system links to the root path
     return "/";
   }
   ```

3. **Updated `package.json`** - Changed default `start` script to use dev client mode

### Testing
After making these changes, you'll need to **rebuild the app once**:

```bash
npm run ios:dev    # or android:dev
```

Then the sign-in should work properly! ✅

---

## Development Workflow Improvements

### Problem
Having to rebuild the entire native app for every code change is slow and inefficient.

### Solution
You already have `expo-dev-client` installed! This allows you to:
- Build native app **once**
- Make JavaScript changes and reload **instantly**
- No rebuilds needed for 99% of development

### Updated npm Scripts

```json
{
  "start": "expo start --dev-client",           // ✅ Uses dev client by default
  "dev": "expo start --dev-client --clear",    // ✅ Starts with cleared cache
  "ios:dev": "expo run:ios --configuration Debug",      // ✅ Build dev client
  "android:dev": "expo run:android --variant debug"     // ✅ Build dev client
}
```

### Workflow

1. **One-time build:**
   ```bash
   npm run ios:dev
   ```

2. **Daily development (no rebuild!):**
   ```bash
   npm start
   ```
   Then press `i` for iOS or `a` for Android

3. **Make changes:**
   - Edit any `.tsx`, `.ts`, `.js` file
   - Save the file
   - App reloads automatically! ⚡

### When You DO Need to Rebuild

Only rebuild if you:
- Add/remove native dependencies (new packages with native code)
- Change `app.json` configuration
- Modify iOS/Android native code directly
- Update Expo SDK version

Otherwise, just save and reload! 🎉

See [DEVELOPMENT.md](./DEVELOPMENT.md) for full details.

