#!/bin/sh

# Xcode Cloud CI Post-Clone Script
# This script runs after the repository is cloned on Xcode Cloud
# It installs dependencies and prepares the Expo project for building

set -e  # Exit on error
set -x  # Print commands for debugging

echo "Starting Xcode Cloud post-clone setup..."

# Navigate to repository root
cd "$CI_WORKSPACE"

# Use pre-installed Node.js on Xcode Cloud
# Xcode Cloud has Node.js pre-installed, so we use it directly
export PATH="/usr/local/bin:$PATH"

# Verify Node.js and npm are available
echo "Node version:"
node --version
echo "npm version:"
npm --version

# Install npm dependencies
# Use --legacy-peer-deps to resolve dependency conflicts
echo "Installing npm dependencies..."
npm install --legacy-peer-deps

# Run Expo prebuild to generate native iOS files
# This creates/updates the ios native project files needed for building
echo "Running Expo prebuild..."
npx expo prebuild --platform ios --clean

# Install CocoaPods dependencies
# This must be done after prebuild to ensure all native modules are configured
echo "Installing CocoaPods..."
cd ios
pod install

echo "Xcode Cloud post-clone setup completed successfully!"

