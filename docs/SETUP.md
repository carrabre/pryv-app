# Quick Setup Guide

Follow these steps to get the Pryv mobile app running.

## 1. Environment Setup

Create a `.env` file in the project root:

```bash
cp .env.example .env
```

Edit `.env` and add your values:

```env
# Get this from thirdweb.com dashboard
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_actual_client_id

# Your Pryv backend URL
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend.com

# Optional: force Stripe flow even on iOS
# EXPO_PUBLIC_APPLE_IAP_ENABLED=false
# Apple Sandbox for development/TestFlight, Production for App Store release
EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT=Sandbox
```

## 2. Install Dependencies

We ship a Yarn lockfile. Prefer installing with Yarn so StoreKit deps like `react-native-iap` stay in sync:

```bash
yarn install
```

If you must use npm, keep `--legacy-peer-deps` enabled to avoid peer resolution issues.

```bash
npm install --legacy-peer-deps
```

## 3. Run the App

> **Native modules require a custom dev client.** After adding any new native dependency (e.g., `react-native-iap`), run:
> ```
> expo prebuild --clean   # or `npx expo prebuild`
> (cd ios && pod install) # ensures Pods pick up new modules
> yarn ios                # rebuild the dev client / run on simulator
> ```
>
> Apple IAP note:
> - Keep `EXPO_PUBLIC_TEE_ENCLAVE_URL` on a public Apple-enabled backend: `https://dev.pryv.ai` for Sandbox/local/TestFlight, `https://api.pryv.ai` for Production.
> - Xcode-local StoreKit configuration is useful for UI and native testing, but it is not supported for backend receipt verification.

### Start Metro bundler:
```bash
npm start
```

### Run on iOS:
```bash
npm run ios
# or press 'i' in the terminal after npm start
```

### Run on Android:
```bash
npm run android
# or press 'a' in the terminal after npm start
```

## 4. Test the App

1. **Login**: App opens to login screen
2. **Connect Wallet**: Choose Google, email, or passkey
3. **Chat**: Once authenticated, you'll see the chat interface
4. **Send Message**: Type a message and press send
5. **Settings**: Tap gear icon to view settings/subscription

## Common Issues

### Issue: "Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID"
**Solution**: Make sure you created `.env` file with valid Thirdweb Client ID

### Issue: "Network request failed"
**Solution**: 
- Check your TEE_ENCLAVE_URL is correct and accessible
- Make sure you're connected to the internet
- Verify backend CORS settings allow your app

### Issue: Build errors
**Solution**: Clear cache and reinstall
```bash
rm -rf node_modules package-lock.json yarn.lock
yarn install
expo start -c
```

### Issue: iOS simulator not opening
**Solution**: 
- Make sure Xcode is installed
- Run: `sudo xcode-select --switch /Applications/Xcode.app`
- Open simulator manually and retry

### Issue: Android emulator not opening
**Solution**:
- Ensure Android Studio is installed
- Create an AVD in Android Studio
- Start emulator before running `npm run android`

## Next Steps

- Read the main [README.md](./README.md) for full documentation
- Customize colors in `constants/Colors.ts`
- Add your own branding/logo
- Configure additional AI models in `constants/models.ts`
- If you plan to test in-app purchases, build an Expo Dev Client with StoreKit support (`yarn expo run:ios`) so `react-native-iap` can access native APIs.
- For a real TestFlight Apple Sandbox run, use `eas build --platform ios --profile testflight` so the beta build stays on `Sandbox` while the release profile remains `Production`.
- The generated iOS project keeps the In-App Purchase capability enabled through `plugins/withAppleIapCapability.js`, so re-running prebuild preserves the native Apple IAP setup.

## Getting Help

If you encounter issues:
1. Check the [README.md](./README.md) troubleshooting section
2. Review Expo documentation: https://docs.expo.dev
3. Check Thirdweb docs: https://portal.thirdweb.com
4. Review `docs/APPLE_IAP_INTEGRATION.md` (added in this change) for StoreKit-specific steps.

---

Happy coding! 🚀
