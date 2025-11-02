# Running on Your Physical Phone

## 🎯 Quick Start

You have two main options to run on your phone:

### Option 1: Expo Go App (Fastest for Testing)
**Pros:** Quick, no build needed
**Cons:** Limited - won't work with custom native code like Thirdweb

### Option 2: Development Build (Recommended)
**Pros:** Full features, works with all native modules
**Cons:** Requires initial build (one-time setup)

---

## 📱 Option 1: Expo Go (Quick Test - May Not Work with Thirdweb)

### Setup:
1. Install Expo Go on your phone:
   - **iOS**: https://apps.apple.com/app/expo-go/id982107779
   - **Android**: https://play.google.com/store/apps/details?id=host.exp.exponent

2. Make sure phone and computer are on same WiFi

3. Start the dev server:
   ```bash
   npm start
   ```

4. Scan QR code:
   - **iOS**: Use Camera app to scan QR code
   - **Android**: Use Expo Go app to scan QR code

**⚠️ Note:** Expo Go may not work with Thirdweb authentication. Use Option 2 instead.

---

## 📱 Option 2: Development Build (Recommended - Works with Everything)

This is what you need for Thirdweb authentication to work properly!

### For iOS (iPhone/iPad)

#### Prerequisites:
- Mac computer (required for iOS builds)
- Xcode installed
- iPhone connected via USB OR same WiFi

#### Steps:

1. **Build the development app (one-time):**
   ```bash
   npm run ios:dev
   ```
   This builds the custom development client with all native modules.

2. **Install on physical device:**
   
   **Method A: USB Connection**
   - Connect iPhone to Mac via USB
   - Trust the computer on your iPhone
   - Run:
     ```bash
     npm run ios:dev -- --device
     ```
   - Select your device from the list

   **Method B: Wireless (if on same WiFi)**
   - Make sure iPhone and Mac are on same WiFi
   - In Xcode, go to Window → Devices and Simulators
   - Select your device and check "Connect via network"
   - Run:
     ```bash
     npm run ios:dev -- --device
     ```

3. **Trust the developer certificate:**
   - On your iPhone: Settings → General → VPN & Device Management
   - Tap your developer profile
   - Tap "Trust"

4. **Launch the app:**
   - App should auto-open after build
   - If not, tap the app icon on your home screen

5. **Start developing:**
   ```bash
   npm start
   ```
   - The app on your phone will connect automatically
   - Changes hot-reload instantly!

### For Android

#### Prerequisites:
- Android phone with USB debugging enabled
- USB cable OR same WiFi network

#### Steps:

1. **Enable Developer Mode on your phone:**
   - Go to Settings → About Phone
   - Tap "Build Number" 7 times
   - Developer Options will unlock

2. **Enable USB Debugging:**
   - Go to Settings → Developer Options
   - Enable "USB Debugging"

3. **Connect phone:**
   
   **Method A: USB Cable**
   - Connect phone to computer via USB
   - Allow USB debugging when prompted
   - Verify connection:
     ```bash
     adb devices
     ```
   - You should see your device listed

   **Method B: Wireless (same WiFi)**
   - Connect via USB first
   - Run:
     ```bash
     adb tcpip 5555
     adb connect YOUR_PHONE_IP:5555
     ```
   - Find IP: Settings → About → Status → IP Address

4. **Build and install:**
   ```bash
   npm run android:dev
   ```
   - App will build and install on your phone
   - First build takes 5-10 minutes

5. **Start developing:**
   ```bash
   npm start
   ```
   - App on your phone connects automatically
   - Changes reload instantly!

---

## 🔄 Daily Workflow (After Initial Build)

Once you've built the development client once, you NEVER need to rebuild unless you:
- Change native code
- Add/remove native dependencies
- Update bundle ID

### Daily Development:
```bash
# 1. Start the dev server
npm start

# 2. Open the app on your phone
# - iOS: Tap the app icon
# - Android: Tap the app icon

# 3. Code and see changes instantly! ⚡
```

---

## 🐛 Troubleshooting

### iPhone Not Detected
```bash
# Check if device is connected
xcrun xctrace list devices

# If not showing, try:
# 1. Unplug and replug USB
# 2. Trust computer again on iPhone
# 3. Restart Xcode
```

### Android Device Not Found
```bash
# Check connection
adb devices

# If empty:
# 1. Enable USB debugging again
# 2. Try different USB port
# 3. Install/update ADB drivers

# Restart ADB server
adb kill-server
adb start-server
adb devices
```

### App Crashes on Phone
```bash
# View logs:
# iOS:
npm run ios:dev -- --device

# Android:
adb logcat *:S ReactNative:V ReactNativeJS:V
```

### "Unable to connect to dev server"
- Make sure phone and computer on same WiFi
- Check firewall isn't blocking connections
- Try USB connection instead
- Restart Metro bundler: `npm start --clear`

### Build Failed
```bash
# Clean and rebuild:
rm -rf ios android .expo node_modules
npm install
npm run ios:dev  # or android:dev
```

---

## ✅ Success Checklist

- [ ] Development build installed on phone
- [ ] App opens successfully
- [ ] Can log in (no verification code error)
- [ ] Changes hot-reload when you edit code
- [ ] No network connection errors

---

## 🎉 You're Ready!

Now you can develop on your phone with:
- Full Thirdweb authentication working
- Hot reload for instant changes
- All native features enabled
- Real device testing

**Pro tip:** Keep your phone plugged in while developing to prevent battery drain!

