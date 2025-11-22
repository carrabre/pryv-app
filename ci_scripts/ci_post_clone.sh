#!/bin/sh
# Xcode Cloud post-clone hook: install Node (if missing), JS deps, Expo prebuild, then pods.
set -euo pipefail
set -x

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

echo "Working directory: $(pwd)"

# Ensure Node is available (Xcode Cloud images don't always expose it on PATH)
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js not found; installing LTS via n..."
  export N_PREFIX="$HOME/n"
  curl -L https://git.io/n-install | bash -s -- -y
  export PATH="$N_PREFIX/bin:$PATH"
  n lts
else
  echo "Node.js version: $(node -v)"
fi

echo "Installing npm dependencies..."
npm ci --legacy-peer-deps

echo "Running Expo prebuild for iOS..."
npx expo prebuild --platform ios --clean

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
