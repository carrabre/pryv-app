#!/bin/bash

# Development Setup Script
# Run this once to set up your development environment

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "$REPO_ROOT" || exit 1

echo "🚀 Setting up Expo development environment..."

# Check if .env exists
if [ ! -f .env ]; then
    echo "📝 Creating .env file from template..."
    cp .env.example .env
    echo "⚠️  Please edit .env and add your EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY"
    echo "   Get it from: https://dashboard.clerk.com (API keys)"
else
    echo "✅ .env file already exists"
fi

# Check if node_modules exists
if [ ! -d node_modules ]; then
    echo "📦 Installing dependencies..."
    npm ci
else
    echo "✅ Dependencies already installed"
fi

echo ""
echo "✨ Setup complete! Next steps:"
echo ""
echo "1. Edit .env and add your Clerk publishable key"
echo "2. Start the local backend (README.md, Quick start)"
echo "3. Build the development client (ONE TIME):"
echo "   npm run ios:dev    # for iOS"
echo "   npm run android:dev  # for Android"
echo ""
echo "4. After building, you can develop without rebuilding:"
echo "   npm start"
echo ""
echo "📖 See README.md and docs/DEVELOPMENT.md for more details"
