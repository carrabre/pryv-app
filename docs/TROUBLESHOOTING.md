# Troubleshooting

## The app stops at start

| Message | Cause |
| --- | --- |
| `Missing EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env` is missing or has no key. Create it from `.env.example` and add the publishable key of your own Clerk application ([sign-in](CONFIGURATION.md#sign-in)) |
| `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY is not a Clerk publishable key` | The value does not begin with `pk_test_` or `pk_live_`, or it is cut off. A secret key (`sk_…`) must never be in this file |
| None: on iOS 27 the app closes at once, and the crash report names `NoSceneLifecycleAdoption` | It was built with Xcode 27. Use Xcode 26 ([why](DEPLOYMENT.md#build-a-release)) |
| `Use an HTTPS API URL …` | `EXPO_PUBLIC_TEE_ENCLAVE_URL` is an HTTP address that is not allowed here. Development builds accept HTTP on loopback, `10.0.2.2` and private IPv4 addresses, not on host names. Production builds and `expo export` accept HTTPS only |

Restart Metro after every change to `.env`.

## The app shows an error right after sign-in

| Message | Cause |
| --- | --- |
| "Cannot reach server. Please check your internet connection." | The backend does not answer at `EXPO_PUBLIC_TEE_ENCLAVE_URL`. See the next section |
| "Failed to connect to server" | The backend answered and refused the sign-in. See below |
| "App auth configuration missing. Please update and try again." | `EXPO_PUBLIC_TEE_ENCLAVE_URL` is empty |

The backend refuses a sign-in with `403 SIGNATURE_INVALID` when one of these is wrong:

- `CLERK_ISSUER` and `CLERK_JWT_PUBLIC_KEY` are not set in the terminal that started it. The local backend
  does not read `pryv-tee/.env`.
- They belong to another Clerk application or instance than the publishable key, or `CLERK_ISSUER` ends
  with a slash.
- The session token lacks the `pryv_dk` claim ([step 3](CONFIGURATION.md#set-up-clerk)).

It answers `TS_EXPIRED` when the clocks of the phone and the computer differ by more than five minutes.

If the Google or Apple page does not lead back into the app, `pryvapp://sso-callback` is missing from
Clerk's allowlist.

## The backend is unavailable

Check that it is running, then the address for the place the app runs in:

| The app runs on | Address |
| --- | --- |
| iOS Simulator | `http://127.0.0.1:8787` |
| Android emulator | `http://10.0.2.2:8787`. There, `127.0.0.1` is the emulator itself |
| A phone | The computer's address, such as `http://192.168.1.20:8787`. Start the backend with `--host 0.0.0.0`, keep both on the same network, and allow local network access when iOS asks |
| Browser | `http://127.0.0.1:8787`, with `PRYV_ALLOWED_CORS_ORIGINS=http://localhost:8081` in the backend's environment |

## Requests fail on Android only

The Android app connects only to servers with TLS 1.3 and X25519MLKEM768. That holds for Clerk and every
other HTTPS host too ([transport](POST_QUANTUM.md#transport)).

## Requests fail on iPhones before iOS 26

They cannot connect to an enclave that runs its default `strict` TLS profile
([transport](POST_QUANTUM.md#transport)).

## The preview or the answer is refused

The app shows the backend's reason, such as a text or a PDF above a limit. Pictures and PDFs that always
fail with a local backend usually mean that something is missing on that computer: ExifTool
(`brew install exiftool`) or the models that read pictures (`make setup` in the backend's folder).

## "Release gate failed" in a production build

The build lists what is missing. `EXPO_PUBLIC_TEE_ENCLAVE_URL` must be an HTTPS address,
`EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` must be set, and neither the bundle nor `app.json` or
the native projects may hold a placeholder. See [the release gate](CONFIGURATION.md#release-gate).

If it finds `example.com` in the bundle, or a flag that does not fold to true, the bundle was probably not
minified. Check that no `ios/.xcode.env.local` replaces `EXTRA_PACKAGER_ARGS`.

## Native dependency errors

Run `npm ci`, then build again with `npm run ios` or `npm run android`. Do not commit `node_modules`,
`ios/Pods`, native build output, or developer-specific workspace state.

If CocoaPods reports a Unicode normalization or `ASCII-8BIT` error, run it with
an explicit UTF-8 locale:

```bash
cd ios
LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install
```

## Apple purchases

Neither the reference server nor the local backend verifies App Store transactions. StoreKit testing in
Xcode can exercise the screens. A sandbox purchase needs a public backend with Apple's credentials.

## Test failures after configuration changes

The tests need no private service. If they fail only on your machine, move `.env` and its variants away and
unset any `EXPO_PUBLIC_*` variable in the shell, then run `npm run check` again.
