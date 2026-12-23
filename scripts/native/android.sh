#!/usr/bin/env bash
# Starts the release app in an Android emulator against server.mjs and asks one question in it. Then the
# same native app with the self-test. Needs KVM, and what self-test.sh started.
# usage: android.sh <API level: 36 or 26> <release APK> <self-test APK> <folder for results>
set -euo pipefail
api=$1 release=$2 self_test=$3 out=$4
app=com.pryv.xyz here=$(dirname "$0") keys=$RUNNER_TEMP/keys
mkdir -p "$out"
export CLERK_USER=user_$api # another user for each phone, because only the first phone can open the chats
trap 'adb logcat -d > "$out/logcat.txt" 2> /dev/null || true; kill $(jobs -p) 2> /dev/null || true; wait' EXIT
sudo chmod 666 /dev/kvm
sudo sysctl -q net.ipv4.ip_unprivileged_port_start=443

# <file> <SHA-256> <folder>: unpacks a download of Google's Android SDK
get() {
  curl -sSfL -o "$RUNNER_TEMP/get.zip" "https://dl.google.com/android/repository/$1"
  echo "$2  $RUNNER_TEMP/get.zip" | sha256sum -c --quiet
  mkdir -p "$3" && unzip -qo "$RUNNER_TEMP/get.zip" -d "$3" && rm "$RUNNER_TEMP/get.zip"
}
image=system-images/android-$api/default
case $api in
  36) get sys-img/android/x86_64-36_r02.zip e1b9d9fb665001ef27b16e57d8762a2d54aec6bff617e17506edb8676667b9da "$ANDROID_HOME/$image" ;;
  26) get sys-img/android/x86_64-26_r01.zip 78a79eb02751b19b6626b785f05d5b0ab3a283596fe9d29e54905090a36fe77d "$ANDROID_HOME/$image" ;;
esac
[ -d "$ANDROID_HOME/emulator" ] || get emulator-linux_x64-16970787.zip a4405349d8a9c52136ab7861e5331dc40e85574bd91cb8889a298a2ff4c52e26 "$ANDROID_HOME"
export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH ANDROID_AVD_HOME=$RUNNER_TEMP/avd
phone=pryv-$api
mkdir -p "$ANDROID_AVD_HOME/$phone.avd"
printf '%s\n' "path=$ANDROID_AVD_HOME/$phone.avd" "target=android-$api" > "$ANDROID_AVD_HOME/$phone.ini"
printf '%s\n' abi.type=x86_64 hw.cpu.arch=x86_64 "image.sysdir.1=$image/x86_64/" hw.lcd.width=1080 hw.lcd.height=2400 \
  hw.lcd.density=420 hw.ramSize=4096 disk.dataPartition.size=6G > "$ANDROID_AVD_HOME/$phone.avd/config.ini"
emulator -avd "$phone" -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > "$out/emulator.txt" 2>&1 &
timeout 300 adb wait-for-device shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 1; done'
echo "emulator: Android $(adb shell getprop ro.build.version.release), API $(adb shell getprop ro.build.version.sdk)"
for _ in $(seq 1 30); do # root, which a phone that has just started may refuse at first
  if [ "$(adb shell id -u 2> /dev/null)" = 0 ]; then break; fi
  adb root > /dev/null 2>&1 || true
  sleep 2
done
adb shell settings put global hide_error_dialogs 1 # such as "System UI isn't responding", on a busy computer
certificate=$(openssl x509 -subject_hash_old -noout -in "$keys/ca.pem").0
adb push "$keys/ca.pem" "/data/local/tmp/$certificate" > /dev/null
adb push "$here/android-device.sh" /data/local/tmp/ > /dev/null
adb shell sh /data/local/tmp/android-device.sh "$certificate"

serve() { node "$here/server.mjs" "$keys" "$1" "$2" >> "$out/$3.log" 2>&1 & server=$!; sleep 1; }
stop() { kill $server; wait $server 2> /dev/null || true; }
picture() { adb exec-out screencap -p > "$out/$1.png"; }
screen() { adb shell 'uiautomator dump /sdcard/screen.xml > /dev/null; cat /sdcard/screen.xml' | sed 's/></>\n</g'; }
wait_for() { # <text> <name of the picture>
  for _ in $(seq 1 30); do
    if screen | grep "$1" > /dev/null; then
      picture "$2"
      echo "$2: \"$1\" is on the screen"
      return
    fi
    sleep 2
  done
  picture "$2"
  echo "$2: \"$1\" is not on the screen"
  return 1
}
tap() { # <pattern>: the last element that matches
  local box; box=$(screen | grep -E "$1" | tail -1 | grep -oE 'bounds="[^"]+"' | tr -c '0-9\n' ' ')
  adb shell input tap $(awk '{ print int(($1 + $3) / 2), int(($2 + $4) / 2) }' <<< "$box")
}
start() {
  adb shell am force-stop $app
  adb shell am start -W -n $app/.MainActivity > /dev/null
}

adb install -r "$release" > /dev/null
serve X25519MLKEM768 443 hybrid
start
wait_for 'Continue with email' signed-out
sleep 10 # for the answer that holds the token
start
wait_for 'What do you want to know?' signed-in
sleep 10 # for the account
tap 'What do you want to know?'
adb shell input text 'My%sname%sis%sAda%sLovelace.'
sleep 2
tap 'clickable="true" enabled="true"' # the button to send is the last one
wait_for 'Approve &amp; Send' preview
tap 'Approve &amp; Send'
wait_for 'Local stub reply' answer
stop
stored() { adb shell "grep -rlE '$1' /data/data/$app" 2> /dev/null; } # files of the app that hold a text
stored walletAddress > /dev/null || { echo 'The storage of the app could not be searched.'; exit 1; }
if stored 'Ada Lovelace|Local stub reply|made-up-client-token|cacheable-answer'; then echo 'These files hold a chat, a token or a response in plain text.'; exit 1; fi
echo 'storage: no chat, token or response in plain text'
serve X25519 443 classical
start
wait_for 'Continue with email' classical
stop

check() { # <address of the backend> <name of the picture>
  local before; before=$(grep -c '^self-test on' "$out/self-test.log" || true)
  echo "self-test with $1" | tee -a "$out/self-test.log" >> "$out/self-test-classical.log"
  start
  sleep 8 # a slow phone ignores a link that starts the app: Expo Router waits 150 ms for it
  adb shell "am start -W -a android.intent.action.VIEW -d 'pryvapp://dev-self-test?tee=$1&harness=https://10.0.2.2/results&autorun=1' $app" > /dev/null
  for _ in $(seq 1 60); do
    sleep 3
    if [ "$(grep -c '^self-test on' "$out/self-test.log" || true)" -gt "$before" ]; then break; fi
  done
  picture "$2"
}
adb uninstall $app > /dev/null
adb install "$self_test" > /dev/null
serve X25519 444 self-test-classical
serve X25519MLKEM768 443 self-test
check https://10.0.2.2 self-test-hybrid
check https://10.0.2.2:444 self-test-classical
check http://10.0.2.2:8787 self-test-cleartext

crash=$(adb logcat -d -b crash | grep -F $app || true)
if [ -n "$crash" ]; then echo "The app crashed: $crash"; exit 1; fi
node "$here/verdict.mjs" android "$out"
