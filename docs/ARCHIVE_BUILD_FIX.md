# Fix for Archive Build Error (Exit Code 65)

## Problem

When running `xcodebuild archive` with `CODE_SIGN_IDENTITY=-` (disabled signing), you get:

```
error: "PryvChat" has entitlements that require signing with a development certificate. 
Enable development signing in the Signing & Capabilities editor.
```

## Root Cause

The Xcode project has `CODE_SIGN_ENTITLEMENTS = PryvChat/PryvChat.entitlements` configured, but the build command disables code signing with `CODE_SIGN_IDENTITY=-`. Xcode requires code signing when entitlements are specified, even if the entitlements file is empty.

**Project change applied**: The project build settings no longer set `CODE_SIGN_ENTITLEMENTS`, which lets Xcode Cloud archives succeed even if a signing-identity override is still present. If you re-enable entitlements later, remove the `CODE_SIGN_IDENTITY=-` override or supply the right signing assets.

**Project change applied**: Target `PryvChat` now declares `DEVELOPMENT_TEAM = NM297ZD5MY` with automatic signing, so you can drop all code-sign overrides from the Cloud command and let Xcode handle signing with your team.

## Recommended fix for Xcode Cloud (no signing override)

Use automatic signing and **do not** pass a `CODE_SIGN_IDENTITY` override. Update the Cloud “Archive” step to:

```bash
xcodebuild archive \
  -workspace /Volumes/workspace/repository/ios/PryvChat.xcworkspace \
  -scheme PryvChat \
  -destination generic/platform=iOS \
  -archivePath /Volumes/workspace/build.xcarchive \
  -derivedDataPath /Volumes/workspace/DerivedData \
  -resultBundleVersion 3 \
  -resultBundlePath /Volumes/workspace/resultbundle.xcresult \
  -resultStreamPath /Volumes/workspace/tmp/resultBundleStreamXXXX.json \  # replace with Cloud-provided path
  -IDEPostProgressNotifications=YES \
  CODE_SIGN_STYLE=Automatic \
  DEVELOPMENT_TEAM=NM297ZD5MY \
  COMPILER_INDEX_STORE_ENABLE=NO \
  -hideShellScriptEnvironment
```

Key changes:
- Removed `CODE_SIGN_IDENTITY=-` (do not disable signing in Cloud)
- Removed `AD_HOC_CODE_SIGNING_ALLOWED=YES` (not needed with automatic signing)
- Keep `CODE_SIGN_ENTITLEMENTS` as-is so future capabilities work

This is the safest approach for Cloud and matches Apple’s expectations for archive builds. Ensure your Xcode Cloud workflow actually uses this command (replace any older step that still includes `CODE_SIGN_IDENTITY=-`).

## Other options (use only if needed)

### Solution 1: Override Entitlements in Build Command (Recommended for Ad-Hoc Builds)

Since the entitlements file is empty, you can disable it during the build:

```bash
xcodebuild archive \
  -workspace /Volumes/workspace/repository/ios/PryvChat.xcworkspace \
  -scheme PryvChat \
  -destination generic/platform=iOS \
  -archivePath /Volumes/workspace/build.xcarchive \
  -derivedDataPath /Volumes/workspace/DerivedData \
  -resultBundleVersion 3 \
  -resultBundlePath /Volumes/workspace/resultbundle.xcresult \
  -resultStreamPath /Volumes/workspace/tmp/resultBundleStreame2403d08-81e2-42d3-9478-4b69bcd37a87.json \
  -IDEPostProgressNotifications=YES \
  CODE_SIGN_IDENTITY=- \
  CODE_SIGN_ENTITLEMENTS= \
  AD_HOC_CODE_SIGNING_ALLOWED=YES \
  CODE_SIGN_STYLE=Automatic \
  DEVELOPMENT_TEAM=NM297ZD5MY \
  COMPILER_INDEX_STORE_ENABLE=NO \
  -hideShellScriptEnvironment
```

**Key change**: Added `CODE_SIGN_ENTITLEMENTS=` (empty value) to override the project setting.

### Solution 2: Use Automatic Code Signing (Recommended for Production)

If you have a valid development team and certificates, use automatic code signing:

```bash
xcodebuild archive \
  -workspace /Volumes/workspace/repository/ios/PryvChat.xcworkspace \
  -scheme PryvChat \
  -destination generic/platform=iOS \
  -archivePath /Volumes/workspace/build.xcarchive \
  -derivedDataPath /Volumes/workspace/DerivedData \
  -resultBundleVersion 3 \
  -resultBundlePath /Volumes/workspace/resultbundle.xcresult \
  -resultStreamPath /Volumes/workspace/tmp/resultBundleStreame2403d08-81e2-42d3-9478-4b69bcd37a87.json \
  -IDEPostProgressNotifications=YES \
  CODE_SIGN_STYLE=Automatic \
  DEVELOPMENT_TEAM=NM297ZD5MY \
  COMPILER_INDEX_STORE_ENABLE=NO \
  -hideShellScriptEnvironment
```

**Key changes**: 
- Removed `CODE_SIGN_IDENTITY=-` (let Xcode use automatic signing)
- Removed `AD_HOC_CODE_SIGNING_ALLOWED=YES` (not needed with automatic signing)
- Keep `CODE_SIGN_ENTITLEMENTS` as is (will use the entitlements file)

### Solution 3: Remove Entitlements File Reference (Permanent Fix)

If you don't need entitlements, you can remove the reference from the Xcode project:

1. Open `ios/PryvChat.xcodeproj` in Xcode
2. Select the "PryvChat" target
3. Go to "Build Settings"
4. Search for "Code Signing Entitlements"
5. Clear the value for both Debug and Release configurations

Or edit `ios/PryvChat.xcodeproj/project.pbxproj` and remove:
```
CODE_SIGN_ENTITLEMENTS = PryvChat/PryvChat.entitlements;
```

## Why This Happens

- **Entitlements require signing**: When an entitlements file is specified, Xcode assumes you need code signing to apply those entitlements
- **Empty entitlements still count**: Even if the entitlements file is empty, Xcode still requires signing
- **Archive builds are stricter**: Archive builds have stricter signing requirements than regular builds

## Verification

After applying the fix, verify the build succeeds:

```bash
# Check the exit code (should be 0)
echo $?

# Verify the archive was created
ls -la /Volumes/workspace/build.xcarchive
```

## Related Files

- **Entitlements**: `ios/PryvChat/PryvChat.entitlements` (currently empty)
- **Project Settings**: `ios/PryvChat.xcodeproj/project.pbxproj`
- **Build Log**: `build_log.txt`

## Additional Notes

- For **Xcode Cloud** builds, use Solution 2 (Automatic Code Signing) as it's the standard approach
- For **local ad-hoc builds**, Solution 1 works well
- If you add entitlements later (e.g., Push Notifications, Keychain Sharing), you'll need proper code signing
