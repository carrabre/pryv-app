# Development

The [quick start](../README.md#quick-start) leads from a clone to a first chat with a local
backend. This page covers the rest.

## Everyday work

```bash
npm start
```

This starts Metro for the installed development client. Run `npm run ios` or `npm run android`
again after a change to native code, a plugin, `app.json` or a native dependency.

`bash scripts/setup-dev.sh` creates `.env` and installs the packages, if either is missing.

To get real answers, start the backend without `--stub-providers` and with the key of a model
provider in its environment ([services](../README.md#services)). Everything you send then goes to
that provider, after redaction. Use made-up data.

## iOS

The project in `ios/` is checked in and is reviewed source. Open `ios/pryv.xcworkspace` in Xcode.
`npm run ios` installs the pods when they are missing. By hand:

```bash
cd ios
LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install
```

Do not run `expo prebuild --clean` unless the change is meant to regenerate native files. The diff is
large: inspect signing, entitlements, permissions and generated files before you commit it.

A real iPhone needs your own Apple team and bundle identifier. The one in the project belongs to Pryv.

## Android

`android/` is not in the repository. `npm run android` generates it from `app.json` and the files in
`plugins/`. After a change to either, delete the folder and run the command again.

You need JDK 17 and the Android SDK: platform 35, build tools 35, an NDK and CMake 3.22.1.
`react-native-iap` needs Kotlin 2.1.20 or newer: keep `kotlinVersion` in `app.json` and the
`./plugins/withKotlinCompiler` version equal.

On Android every HTTPS request of the app, those to Clerk included, needs a server with TLS 1.3 and
X25519MLKEM768 ([transport](POST_QUANTUM.md#transport)). Clerk's servers had it on 22 December 2026. If
sign-in works on iOS but not on Android, look there first.

`app.json` blocks permissions that packages ask for and no feature on Android uses, such as the camera:
there the app attaches files only. A new feature may have to unblock one.

## Browser

```bash
npx expo start --web
```

Open `http://localhost:8081`, and start the local backend with that origin allowed:

```bash
PRYV_ALLOWED_CORS_ORIGINS=http://localhost:8081 \
  .venv/bin/python scripts/dev/sealed_local_server.py --stub-providers
```

Use the browser build to work on the interface, not for real accounts. A browser has no Keychain, so
every key lives in the memory of the page. After a reload the page is a new device: it cannot open
chats saved before, and it takes another of the ten places in the user's list of devices.
Dictation is not available.

An export is a production build, so it refuses the HTTP address from `.env.example`. It also needs the
Clerk key:

```bash
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://api.example.com npx expo export --platform web
```

## Verified-only builds

The local backend also speaks the sealed channel, with a test root and test signers in place of a real
enclave. Start it with a folder for these test keys, and save what it prints:

```bash
# in pryv-tee, with CLERK_ISSUER and CLERK_JWT_PUBLIC_KEY set as in the quick start
.venv/bin/python scripts/dev/sealed_local_server.py --stub-providers \
  --state-dir ~/.pryv-sealed-dev > /tmp/pryv-sealed.json
```

Turn that output into settings which only development builds read:

```bash
# in pryv-app
node -e '
const s = JSON.parse(require("fs").readFileSync("/tmp/pryv-sealed.json", "utf8"));
console.log(`EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE=true
EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT=${s.testRoot}
EXPO_PUBLIC_PRYV_SEALED_SIGNERS=\x27${JSON.stringify(s.signers)}\x27
EXPO_PUBLIC_PRYV_SEALED_POLICY=\x27${JSON.stringify(s.policy)}\x27`);
' > .env.development.local
npm start
```

A red banner shows that the test root is in use. The policy is valid for 14 days: after that, start the
backend again and repeat the second step. Delete `.env.development.local` to return to a standard build.

## Self-test on a phone

Development builds have a page that checks the cryptography on the device: the shared test vectors, real
AWS Nitro documents, and against the local backend a sealed preview, a sealed answer and the whole life of
an account key. Set up a verified-only build as above, then open this link on the device:

```text
pryvapp://dev-self-test?tee=http://192.168.1.20:8787&autorun=1
```

Add `&harness=<address>` to receive the results as JSON. Both addresses must be on loopback or in a private
network. `EXPO_PUBLIC_SELF_TEST_TEE_URL` and `EXPO_PUBLIC_SELF_TEST_HARNESS_URL` set them without the link.

## Tests and checks

```bash
npm run check
```

It needs `npm ci` and `npm --prefix backend ci`, and no `.env`, account or network.

Tests must use synthetic identifiers and reserved hosts such as `example.com`, `127.0.0.1` and
`192.0.2.1`. Never commit real account identifiers, signatures, session tokens, receipts, prompts or
customer data.

## Native test

`.github/workflows/native.yml` builds the release app for both systems, checks the finished app, starts it in
an Android emulator and an iPhone simulator, and then runs the [self-test](#self-test-on-a-phone) in the same
native app. It runs when native files change. By hand, start "Native app" on the Actions page. The scripts are in
`scripts/native/`. `server.mjs` stands in for Clerk, passes everything else to the backend of `pryv-tee`, and
records from the wire which key exchange each connection offers and uses.

It covers the sign-in sheet, a restart as a signed-in user, the secure store, all checks of the self-test, and a
server with and one without X25519MLKEM768. On Android it also covers plain HTTP, and one question with its
preview and answer. It does not cover a real phone, store signing, purchases, dictation, or the live servers of
Pryv and Clerk.

After a change to a package with native iOS code, run `pod install` and commit `ios/Podfile.lock`: the test
fails if it is out of date.

## Dependency changes

Use npm and commit the resulting lockfile. Review license changes and run:

```bash
node scripts/check-advisories.mjs
npm --prefix backend audit --audit-level=high
```

Do not silence an advisory only to make CI pass. Document any temporary override and the condition for
removing it. `scripts/check-advisories.mjs` holds the exceptions for the app, each with its reason and an
end date.

`npm audit fix` is not safe here: it moves React Navigation to a release without `query-string`, which
Expo Router 5 loads without listing it as a dependency. Update the affected packages by name instead.
