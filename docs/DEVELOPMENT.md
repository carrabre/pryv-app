# Development Guide

## Quick Start - No Rebuild Required! 🎉

Thanks to `expo-dev-client`, you only need to build the native app **once**, then you can reload JavaScript changes instantly!

### Initial Setup (One Time Only)

1. **Create your .env file:**
   ```bash
   cp .env.example .env
   ```

2. **Add your Thirdweb Client ID:**
   - Get it from https://thirdweb.com/dashboard/settings
   - Update `EXPO_PUBLIC_THIRDWEB_CLIENT_ID` in your `.env` file

3. **Build the development client (ONE TIME):**
   ```bash
   # For iOS
   npm run ios:dev
   
   # For Android
   npm run android:dev
   ```

### Daily Development (No Rebuild!)

After the initial build, just run:

```bash
npm start
# or
npm run dev  # starts with cache cleared
```

Then:
- Press `i` for iOS simulator
- Press `a` for Android emulator
- Scan QR code for physical device

**Any JavaScript changes will reload instantly!** ⚡

### When Do You Need to Rebuild?

You ONLY need to rebuild if you:
- Change native code (iOS/Android folders)
- Add/remove native dependencies
- Modify `app.json` configuration
- Update Expo SDK version

### Scripts Available

- `npm start` - Start development server (dev client mode)
- `npm run dev` - Start with cleared cache
- `npm run ios:dev` - Build and run iOS development client
- `npm run android:dev` - Build and run Android development client
- `npm run build:dev` - Build iOS development client

### Troubleshooting

**If you see "Invalid redirect URL" error:**
1. Make sure your `.env` file has the correct `EXPO_PUBLIC_THIRDWEB_CLIENT_ID`
2. Rebuild the app once after adding the .env file
3. The redirect URL is now configured as `com.thirdweb.demo://wallet-callback`

**Metro bundler not connecting:**
1. Run `npm run dev` to clear cache
2. Make sure no other metro instances are running
3. Check that your device/simulator is on the same network

**Need to reset everything:**
```bash
# Clear all caches
rm -rf node_modules
npm install
npx expo start --clear

# If that doesn't work, rebuild
npm run ios:dev  # or android:dev
```

