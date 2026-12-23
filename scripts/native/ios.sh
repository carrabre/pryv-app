#!/usr/bin/env bash
# Starts the release app in an iPhone simulator against server.mjs. Then the same native app with the
# self-test. usage: [IOS=<version>] [PHONE=<name>] ios.sh <release app> <self-test app> <folder for results>
set -euo pipefail
release=$1 self_test=$2 out=$3
app=com.pryv.xyz here=$(dirname "$0") keys=$RUNNER_TEMP/keys
finish() { # after a failure, keep what the app reported to the system
  if [ $? != 0 ]; then
    xcrun simctl spawn "${phone:-booted}" log show --last 15m --style compact --predicate 'process == "pryv" && (messageType == error || messageType == fault)' > "$out/device.log" 2>&1 || true
  fi
  kill $(jobs -p) 2> /dev/null || true
}
trap finish EXIT
echo '127.0.0.1 api.pryv.ai clerk.pryv.test' | sudo tee -a /etc/hosts > /dev/null

export IOS=${IOS:-} PHONE=${PHONE:-iPhone 17}
runtime=$(xcrun simctl list runtimes -j | node -p '
  JSON.parse(require("fs").readFileSync(0)).runtimes
    .filter((r) => r.isAvailable && r.version.startsWith(process.env.IOS) && r.supportedDeviceTypes?.some((d) => d.name === process.env.PHONE))
    .sort((a, b) => a.version.localeCompare(b.version, "en", { numeric: true })).at(-1).identifier')
phone=$(xcrun simctl create pryv-test "$PHONE" "$runtime")
echo "simulator: $PHONE, $runtime"
# Links with the app's scheme open it without a question.
settings=~/Library/Developer/CoreSimulator/Devices/$phone/data/Library/Preferences
mkdir -p "$settings"
/usr/libexec/PlistBuddy -c 'Add :com.apple.CoreSimulator.CoreSimulatorBridge-->pryvapp string com.pryv.xyz' "$settings/com.apple.launchservices.schemeapproval.plist" > /dev/null
xcrun simctl boot "$phone"
xcrun simctl bootstatus "$phone" -b > /dev/null
xcrun simctl keychain "$phone" add-root-cert "$keys/ca.pem"

serve() { node "$here/server.mjs" "$keys" "$1" "$2" >> "$out/$3.log" 2>&1 & server=$!; sleep 1; }
stop() { kill $server; wait $server 2> /dev/null || true; }
picture() { xcrun simctl io "$phone" screenshot "$out/$1.png" > /dev/null 2>&1; }
start() { # <text to wait for> <name of the picture>
  xcrun simctl terminate "$phone" $app 2> /dev/null || true
  local pid; pid=$(xcrun simctl launch "$phone" $app | sed 's/.*: //')
  for _ in $(seq 1 12); do
    sleep 5
    picture "$2"
    if swift "$here/words.swift" "$out/$2.png" | grep "$1" > /dev/null; then
      sleep 10 # for the requests of this screen
      ps -p "$pid" > /dev/null && echo "$2: \"$1\" is on the screen" && return
    fi
  done
  echo "$2: \"$1\" is not on the screen"
  return 1
}

xcrun simctl install "$phone" "$release"
serve X25519MLKEM768 443 hybrid
start 'Sign In' signed-out
start 'How can I assist' signed-in
stop
stored() { grep -rlE "$1" "$(xcrun simctl get_app_container "$phone" $app data)"; } # files of the app that hold a text
stored walletAddress > /dev/null || { echo 'The storage of the app could not be searched.'; exit 1; }
if stored 'made-up-client-token|cacheable-answer'; then echo 'These files hold a token or a response in plain text.'; exit 1; fi
echo 'storage: no token or response in plain text'
serve X25519 443 classical
start 'How can I assist' classical
stop

check() { # <address of the backend> <name of the picture>
  local before; before=$(grep -c '^self-test on' "$out/self-test.log" || true)
  echo "self-test with $1" | tee -a "$out/self-test.log" >> "$out/self-test-classical.log"
  xcrun simctl terminate "$phone" $app 2> /dev/null || true
  xcrun simctl launch "$phone" $app > /dev/null
  sleep 8 # the simulator may fail to open a link when the app has just ended
  xcrun simctl openurl "$phone" "pryvapp://dev-self-test?tee=$1&harness=https://127.0.0.1/results&autorun=1"
  for _ in $(seq 1 60); do
    sleep 3
    if [ "$(grep -c '^self-test on' "$out/self-test.log" || true)" -gt "$before" ]; then break; fi
  done
  picture "$2"
}
xcrun simctl uninstall "$phone" $app
xcrun simctl install "$phone" "$self_test"
serve X25519 444 self-test-classical
serve X25519MLKEM768 443 self-test
check https://127.0.0.1 self-test-hybrid
check https://127.0.0.1:444 self-test-classical

if cp ~/Library/Logs/DiagnosticReports/pryv* "$out/" 2> /dev/null; then echo 'The app crashed.'; exit 1; fi
node "$here/verdict.mjs" ios "$out"
