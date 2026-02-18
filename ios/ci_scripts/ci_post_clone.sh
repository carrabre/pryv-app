#!/bin/bash
set -euo pipefail
set -x

echo "Running ci_post_clone.sh from ios/ci_scripts"

# cd out of ios/ci_scripts into project root
cd "$(dirname "$0")/../.."
echo "Working directory: $(pwd)"

# Ensure UTF-8 locale so CocoaPods does not crash on normalization
export LANG=en_US.UTF-8

# In Xcode Cloud, use a workspace-local CocoaPods home to avoid stale global repo state.
if [ -n "${CI_WORKSPACE:-}" ]; then
  export CP_HOME_DIR="${PWD}/.cocoapods"
  mkdir -p "$CP_HOME_DIR/repos"
  echo "Using isolated CocoaPods home: $CP_HOME_DIR"
fi

# Install JS deps using Yarn (preferred) or npm fallback
if command -v yarn >/dev/null 2>&1; then
  echo "Installing JS dependencies with yarn..."
  yarn install --frozen-lockfile
elif command -v npm >/dev/null 2>&1; then
  echo "Yarn missing. Installing JS dependencies with npm..."
  npm ci --legacy-peer-deps || npm install --legacy-peer-deps
else
  echo "Neither yarn nor npm found. Installing Node + Yarn via Homebrew..."
  brew install node yarn
  yarn install --frozen-lockfile
fi

# Install CocoaPods if missing
if ! command -v pod >/dev/null 2>&1; then
  echo "Installing CocoaPods..."
  sudo gem install cocoapods
fi

reset_cocoapods_trunk_source() {
  local pod_repos_dir
  pod_repos_dir="$(pod env | awk -F': ' '/Repos directory:/ {print $2; exit}')"

  # In CI images, trunk can exist in a stale state and block pod install source setup.
  pod repo remove trunk >/dev/null 2>&1 || true

  if [ -n "$pod_repos_dir" ] && [ -d "$pod_repos_dir" ]; then
    rm -rf "$pod_repos_dir/trunk" || true
  fi
}

ensure_cocoapods_trunk_source() {
  reset_cocoapods_trunk_source

  # Seed trunk CDN explicitly to avoid "Unable to add a source ... named `trunk`" in CI.
  if ! pod repo add-cdn trunk https://cdn.cocoapods.org/ >/dev/null 2>&1; then
    echo "Warning: Could not pre-add CocoaPods trunk CDN source; continuing with pod install."
  fi
}

install_pods_with_recovery() {
  local pod_log_file
  pod_log_file="$(mktemp)"

  set +e
  pod install 2>&1 | tee "$pod_log_file"
  local pod_status=${PIPESTATUS[0]}
  set -e

  if [ "$pod_status" -eq 0 ]; then
    rm -f "$pod_log_file"
    return 0
  fi

  if grep -Eq 'Unable to add a source with url .* named `trunk`' "$pod_log_file"; then
    echo "Detected CocoaPods trunk source collision; resetting trunk source and retrying once..."
    ensure_cocoapods_trunk_source
    pod install
  else
    echo "pod install failed for a non-recoverable reason. See log: $pod_log_file"
    return "$pod_status"
  fi

  rm -f "$pod_log_file"
}

# Install Pods for the iOS target
if [ -f "ios/Podfile" ]; then
  echo "Running pod install in ios/..."
  cd ios
  ensure_cocoapods_trunk_source
  install_pods_with_recovery
else
  echo "No Podfile found at ios/Podfile; skipping pod install."
fi
