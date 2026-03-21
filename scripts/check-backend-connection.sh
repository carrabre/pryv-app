#!/bin/bash

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "$REPO_ROOT" || exit 1

read_env_value() {
    local key="$1"
    sed -nE "s/^[[:space:]]*${key}[[:space:]]*=[[:space:]]*['\"]?([^'\"]*)['\"]?[[:space:]]*$/\1/p" .env | head -n 1
}

get_http_code() {
    local url="$1"
    local response
    response=$(curl -i --max-time 5 "$url" 2>/dev/null) || return 1
    printf '%s\n' "$response" | sed -n '1s/.* \([0-9][0-9][0-9]\) .*/\1/p' | head -n 1
}

echo "🔍 Backend Connection Diagnostic"
echo "================================"
echo ""

# Check if .env exists
if [ -f .env ]; then
    echo "✅ .env file found"
    echo ""
    echo "📋 Environment Configuration:"
    grep -E '^[[:space:]]*EXPO_PUBLIC_TEE_ENCLAVE_URL[[:space:]]*=' .env || echo "❌ EXPO_PUBLIC_TEE_ENCLAVE_URL not found in .env"
    echo ""
else
    echo "❌ .env file NOT found!"
    echo "Please create a .env file with:"
    echo "EXPO_PUBLIC_TEE_ENCLAVE_URL=http://YOUR_BACKEND_URL"
    echo ""
    exit 1
fi

# Extract the URL
BACKEND_URL="$(read_env_value EXPO_PUBLIC_TEE_ENCLAVE_URL)"
BACKEND_URL="${BACKEND_URL%/}"

if [ -z "$BACKEND_URL" ]; then
    echo "❌ EXPO_PUBLIC_TEE_ENCLAVE_URL is not set in .env"
    exit 1
fi

echo "🌐 Backend URL: $BACKEND_URL"
echo ""

# Test backend connectivity
echo "🧪 Testing backend connectivity..."
echo ""

# Test user-hash endpoint first because it is part of the app's required auth flow.
echo "1. Testing /user-hash endpoint connectivity:"
USER_HASH_HTTP_CODE="$(get_http_code "$BACKEND_URL/user-hash?walletAddress=test&message=test&signature=test")"
if [ -z "$USER_HASH_HTTP_CODE" ]; then
    echo "   ❌ Cannot connect to backend"
else
    echo "   ✅ Backend is responding (HTTP $USER_HASH_HTTP_CODE)"
fi
echo ""

# /health is optional in this repo's backend, so treat it as informational only.
echo "2. Testing optional /health endpoint:"
HEALTH_HTTP_CODE="$(get_http_code "$BACKEND_URL/health")"
if [ -z "$HEALTH_HTTP_CODE" ]; then
    echo "   ℹ️  No response from /health (backend may still be reachable via app endpoints)"
elif [ "$HEALTH_HTTP_CODE" -ge 200 ] && [ "$HEALTH_HTTP_CODE" -lt 400 ]; then
    echo "   ✅ /health is available (HTTP $HEALTH_HTTP_CODE)"
    curl -s "$BACKEND_URL/health" | head -5
else
    echo "   ℹ️  /health returned HTTP $HEALTH_HTTP_CODE"
    echo ""
    echo "   This backend appears to use authenticated app endpoints instead of a public health check."
fi
echo ""

# Test subscription-status endpoint with a dummy auth action to confirm the route exists.
echo "3. Testing /subscription-status endpoint connectivity:"
SUBSCRIPTION_HTTP_CODE="$(get_http_code "$BACKEND_URL/subscription-status?userId=test&walletAddress=test&message=test&signature=test")"
if [ -z "$SUBSCRIPTION_HTTP_CODE" ]; then
    echo "   ❌ Cannot connect to backend"
else
    echo "   ✅ Backend is responding (HTTP $SUBSCRIPTION_HTTP_CODE)"
fi
echo ""

# Get local IP for reference
echo "📍 Your Local IP Addresses:"
if [[ "$OSTYPE" == "darwin"* ]]; then
    # macOS
    ifconfig | grep "inet " | grep -v 127.0.0.1 | awk '{print "   " $2}'
else
    # Linux
    hostname -I | tr ' ' '\n' | grep -v '^$' | awk '{print "   " $1}'
fi
echo ""

echo "💡 Quick Reference:"
echo "   iOS Simulator:     http://localhost:8000"
echo "   Android Emulator:  http://10.0.2.2:8000"
echo "   Physical Device:   http://[YOUR_LOCAL_IP]:8000"
echo ""

# Platform detection
echo "🎯 Recommendations:"
if [[ "$BACKEND_URL" == *"localhost"* ]]; then
    echo "   • Your URL uses 'localhost' - This works for iOS Simulator only"
    echo "   • For Android Emulator, use: http://10.0.2.2:PORT"
elif [[ "$BACKEND_URL" == *"10.0.2.2"* ]]; then
    echo "   • Your URL uses '10.0.2.2' - This works for Android Emulator only"
    echo "   • For iOS Simulator, use: http://localhost:PORT"
elif [[ "$BACKEND_URL" == *"192.168"* ]] || [[ "$BACKEND_URL" == *"10.0.0"* ]]; then
    echo "   • Your URL uses a local IP - This should work for physical devices"
    echo "   • Make sure your device is on the same WiFi network"
else
    echo "   • Your URL appears to be a remote server"
    echo "   • Make sure it's accessible from your device"
fi
echo ""

echo "✅ Diagnostic Complete!"
echo ""
echo "If backend is not reachable:"
echo "1. Start your backend server"
echo "2. Update .env with correct URL"
echo "3. Restart Expo: npx expo start -c"
