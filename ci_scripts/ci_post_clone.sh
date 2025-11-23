#!/bin/sh
# Xcode Cloud post-clone hook: install JS deps and pods. Do not regenerate ios/ in CI.
set -euo pipefail
set -x

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

echo "Working directory: $(pwd)"

# Ensure Node is available (Xcode Cloud images sometimes miss it on PATH)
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

# Intentionally NOT running `expo prebuild` here so Cloud builds the same checked-in ios/ project.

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
