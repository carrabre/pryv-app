#!/bin/sh
set -euo pipefail
set -x

# Move to repo root; Xcode Cloud sets CI_PRIMARY_REPOSITORY_PATH
cd "${CI_PRIMARY_REPOSITORY_PATH:-$(cd "$(dirname "$0")/../.." && pwd)}"

echo "Installing npm dependencies..."
npm ci --legacy-peer-deps

echo "Running CocoaPods install for Xcode Cloud..."
cd ios
if command -v bundle >/dev/null 2>&1 && [ -f "../Gemfile" ]; then
  bundle exec pod install
else
  pod install
fi
