#!/usr/bin/env bash
# Turns this checkout into a release app that keeps the self-test (docs/DEVELOPMENT.md), and starts what the
# self-test needs: the local backend of pryv-tee, with stand-ins for model providers and storage.
# usage: self-test.sh <folder for results>
set -euo pipefail
commit=3e6c05eb6bbd7d7ee1719c371345da73d0cf6b79 # of https://github.com/carrabre/pryv-tee
here=$(dirname "$0") tee=$RUNNER_TEMP/tee keys=$RUNNER_TEMP/keys
git init -q "$tee"
git -C "$tee" fetch -q --depth 1 https://github.com/carrabre/pryv-tee "$commit"
git -C "$tee" checkout -q FETCH_HEAD
python3 -m venv "$tee/.venv"
"$tee/.venv/bin/pip" install -q --disable-pip-version-check -r "$tee/requirements.txt"

bash "$here/keys.sh" "$keys"
export CLERK_ISSUER=https://clerk.pryv.test CLERK_JWT_PUBLIC_KEY="$(cat "$keys/clerk.pub")"
nohup "$tee/.venv/bin/python" "$tee/scripts/dev/sealed_local_server.py" --stub-providers > "$RUNNER_TEMP/sealed.json" 2> "$1/backend.txt" &
curl -sSf --retry 90 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:8787/.well-known/pryv-capabilities 2> /dev/null
node -e '
const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
console.log(`EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT=${s.testRoot}
EXPO_PUBLIC_PRYV_SEALED_SIGNERS=\x27${JSON.stringify(s.signers)}\x27
EXPO_PUBLIC_PRYV_SEALED_POLICY=\x27${JSON.stringify(s.policy)}\x27`);
' "$RUNNER_TEMP/sealed.json" > .env.production.local
# Production bundles leave the self-test out, because these files ask for a development build.
perl -pi -e 's/__DEV__/true/g' app/dev-self-test.tsx app/_layout.tsx app/+native-intent.tsx
