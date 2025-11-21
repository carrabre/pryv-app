#!/bin/sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [ -f "ios/Podfile" ]; then
  echo "Running CocoaPods install (post-clone) for Xcode Cloud..."
  cd ios
  if command -v bundle >/dev/null 2>&1 && [ -f "../Gemfile" ]; then
    bundle exec pod install
  else
    pod install
  fi
else
  echo "No Podfile found at ios/Podfile; skipping pod install."
fi
