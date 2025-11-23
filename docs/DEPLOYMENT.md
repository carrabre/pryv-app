# Deployment Flow

This project ships through Xcode Cloud for iOS. We keep the native iOS project checked in and let Cloud handle dependencies via a minimal post-clone script.

## Prerequisites
- `ios/Podfile` and `Podfile.lock` committed.
- No Expo prebuild in CI (the checked-in `ios/` project is the source of truth).
- Xcode Cloud workflow pointing at the `PryvChat` scheme and `ios/PryvChat.xcworkspace`.

## Xcode Cloud build flow
1) **Clone**: Cloud checks out the repo.  
2) **Post-clone hook**: `ios/ci_scripts/ci_post_clone.sh` runs automatically. It:
   - Ensures Node and CocoaPods via Homebrew (installs if missing).
   - Runs `npm ci --legacy-peer-deps` (falls back to `npm install` if needed).
   - Runs `pod install` in `ios/` to generate the Pods project and xcconfigs.
3) **Archive**: Cloud runs `xcodebuild archive` using the workspace/scheme above.

## Local release archive (sanity check)
From the repo root:
```bash
cd ios
pod install
cd ..
npm ci --legacy-peer-deps
xcodebuild archive \
  -workspace ios/PryvChat.xcworkspace \
  -scheme PryvChat \
  -destination "generic/platform=iOS" \
  -archivePath ./build.xcarchive
```
Use this to validate before pushing to Cloud.

## Notes and guardrails
- Keep `ios/ci_scripts/ci_post_clone.sh` executable and in git; Cloud only auto-runs scripts in `ios/ci_scripts/`.
- Do **not** run `expo prebuild --clean` in CI; it would regenerate `ios/` and wipe signing settings.
- If Cloud fails on missing Pods xcconfig, check the post-clone log to confirm `pod install` ran successfully.
