#!/bin/bash

# This script tests the /user-hash endpoint with actual values from your app
# Copy the exact values from your console logs

BASE_URL="https://4frqzeecuymfttcza64q6imszqs4kcsz4k7r532egrbn4wkke6wa.hostedapp.work"

if [ -z "$WALLET" ] || [ -z "$MESSAGE" ] || [ -z "$SIGNATURE" ]; then
  echo "❌ ERROR: Missing environment variables"
  echo ""
  echo "Usage: Get the values from your app console logs and run:"
  echo ""
  echo '  WALLET="0x..." MESSAGE="Retrieve..." SIGNATURE="0x..." ./scripts/test_user_hash.sh'
  echo ""
  echo "Look for these logs:"
  echo "  📦 [AUTH] Complete payload for /user-hash:"
  echo "    ├─ walletAddress: [COPY THIS]"
  echo "    ├─ message (original): [COPY THIS]"
  echo "    ├─ signature: [COPY THIS]"
  echo ""
  exit 1
fi

# URL encode the message
ENCODED_MESSAGE=$(printf '%s' "$MESSAGE" | jq -sRr @uri)

echo "Testing /user-hash with actual app values..."
echo ""
echo "Wallet: $WALLET"
echo "Message: $MESSAGE"
echo "Signature: ${SIGNATURE:0:20}..."
echo ""

URL="$BASE_URL/user-hash?walletAddress=$WALLET&message=$ENCODED_MESSAGE&signature=$SIGNATURE"

echo "Full URL: ${URL:0:150}..."
echo ""
echo "Making request..."
echo ""

curl -v "$URL"

echo ""
echo ""
echo "If this returns a 500 error with HTML, the backend has a bug."
echo "If this returns valid JSON, the issue is in the app's request formatting."
