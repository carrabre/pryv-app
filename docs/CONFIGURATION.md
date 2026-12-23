# Configuration

Copy `.env.example` to `.env`. Git ignores every other environment file.

Every variable that begins with `EXPO_PUBLIC_` becomes part of the app, where anyone can read
it. Put public identifiers and addresses there, never a secret, private key, server key or
password. Metro reads `.env` when it starts, so restart it after a change.

"Default" below is what the app does when a variable is missing, or empty in `.env`. Three lines in
`.env.example` differ on purpose: they switch off Apple purchases, Stripe and the voice model
download for development.

## Required

| Variable | Purpose | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | Publishable key of your own Clerk application | None. The app stops at start |
| `EXPO_PUBLIC_TEE_ENCLAVE_URL` | Address of the backend. HTTPS; development builds also accept HTTP on loopback, `10.0.2.2` and private IPv4 addresses | None. Sign-in reports a missing configuration |

## Sign-in

Users sign in with Clerk: an email code, Google or Apple. One Clerk application serves the app
and the backend.

### Set up Clerk

Create an application in the [Clerk dashboard](https://dashboard.clerk.com). A new one starts
with a development instance, which is all you need here.

1. **Native applications:** turn on the Native API. Under "Allowlist for mobile SSO redirect" add
   `pryvapp://sso-callback`.
2. **User & authentication:** turn on email with a verification code, for sign-up and sign-in.
   Turn passwords off. Turn on Google and Apple if you want them: a development instance uses
   Clerk's shared credentials, a production instance needs your own.
3. **Sessions**, "Customize session token": add this claim.

   ```json
   {"pryv_dk": "{{user.unsafe_metadata.pryv_devices}}"}
   ```

4. **API keys:** copy three values. All of them are public.

| Value in Clerk | Goes to |
| --- | --- |
| Publishable key (`pk_test_…`) | `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` in this app's `.env` |
| Frontend API URL (`https://….clerk.accounts.dev`) | `CLERK_ISSUER` of the backend, without a slash at the end |
| JWKS public key in PEM format | `CLERK_JWT_PUBLIC_KEY` of the backend, with real line breaks or `\n` |

If you change the key in Clerk, change it in the backend too. In the enclave that takes a new
release, because the key is part of what is measured.

### How it works

- **Clerk says who the user is.** It checks the email code, Google or Apple, and issues session
  tokens that expire after one minute.
- **The phone signs each request** with a key of its own, kept in the Keychain or Keystore. The app
  adds the address of this key to the user's Clerk record, and the `pryv_dk` claim puts the list into
  the token. The backend accepts a token only together with a signature from a listed key, so a
  copied token alone authorizes nothing. The list holds ten devices. The oldest drops out and is added
  again when it is next used.
- **The backend checks the token itself**, with the public key from its settings. It never calls
  Clerk. It accepts a token for five minutes after it expired, so that long uploads can finish.
- **An account is the Clerk application plus the user's ID in it.** The same person has another,
  empty account in another Clerk application or instance. The code calls the identifier an address
  because it has that shape. It is not a wallet.
- **Sessions end.** Clerk ends one after seven days by default. The app then asks for a new sign-in and
  goes back to hiding every type of personal data.
- **Signing out** removes the phone from the list and deletes its signing key, its copy of the account
  key, the waiting requests and temporary files. If the phone holds the only key to the chats, the app
  says so first and keeps that key, because nothing else could open them.

### What Clerk is trusted with

- Clerk knows each user's email address, what Google or Apple passes on, and when the user is active.
- Clerk, or anyone who controls it or the user's email, Google or Apple account, can add a device and
  act as that user: ask questions on the plan, manage billing, and delete chats or the account.
- Clerk cannot read saved chats. Their keys never reach Clerk or the backend: the chats open with a key
  on the phone, or with the account key and its recovery key ([chat keys](ARCHITECTURE.md#saved-chats-and-their-keys)).

**Existing wallet accounts are not linked yet.** Up to the previous version users signed in with a
wallet, and the web app still does. Nothing connects such an account to a Clerk account. After the
update these users see a new, empty account. Their chats and plan stay with the old one, and the
backend refuses to restore an Apple purchase that belongs to it. Before this version goes to them, the
owner has to decide how accounts are linked, or tell users what happens to their old one.

## Links

| Variable | Purpose | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_APP_SCHEME` | Scheme of the links that lead back into the app after sign-in and payment. A change also needs `scheme` in `app.json`, `ios/pryv/Info.plist`, the Clerk allowlist and the list in the backend's `app.py` | `pryvapp` |
| `EXPO_PUBLIC_PROJECT_SITE_URL` | Project home page | `https://www.pryv.ai` |
| `EXPO_PUBLIC_PRIVACY_POLICY_URL` | Privacy policy | `https://www.pryv.ai/privacy-policy` |
| `EXPO_PUBLIC_TERMS_OF_USE_URL` | Terms of use | `https://www.pryv.ai/terms-of-use` |
| `EXPO_PUBLIC_STRIPE_PORTAL_RETURN_URL` | Page after Stripe's billing portal. The backend accepts it only if its origin is in `PRYV_ALLOWED_REDIRECT_ORIGINS` | `https://pryv.xyz/manage` |

The defaults are Pryv's own pages. A redistributed app sets its own.

## Purchases

iPhones buy through Apple, Android and the browser through Stripe. What this means for the stores is
under [billing](DEPLOYMENT.md#billing). The local backend gives every account a Pro plan and sells
nothing.

| Variable | Purpose | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_APPLE_IAP_ENABLED` | `false` removes Apple purchases. iPhones then offer no plan | On |
| `EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT` | `Sandbox` for development and TestFlight, `Production` for the App Store | `Sandbox`. A release build that leaves it out reports a billing error |
| `EXPO_PUBLIC_APPLE_IAP_ALLOW_LOCAL_BACKEND` | `true` allows Apple purchases with a backend on a private address. The local backend cannot confirm them | Off |
| `EXPO_PUBLIC_APPLE_IAP_SANDBOX_FORCE_PURCHASE_FLOW` | `true` opens the purchase sheet although a plan is active. Development builds in the sandbox only | Off |
| `EXPO_PUBLIC_APPLE_IAP_DEBUG_PANEL` | `true` shows a panel with purchase details and keeps a log on the phone until sign-out | Off |
| `EXPO_PUBLIC_STRIPE_CHECKOUT_ENABLED` | `false` removes Stripe checkout. Android and the browser then offer no plan | On |
| `EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID`, `EXPO_PUBLIC_STRIPE_PRO_PRICE_ID` | Stripe price of each plan | None. The app sends the plan's name and the backend picks the price |

## Verified-only builds

Such a build sends previews, prompts, cancellations and status reads only through the sealed channel,
after it has verified the enclave. See [request boundaries](POST_QUANTUM.md#request-boundaries).

| Variable | Purpose | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE` | Any value except `false` makes the build verified-only | Off |
| `EXPO_PUBLIC_PRYV_SEALED_SIGNERS` | Public keys of the policy signers, as JSON. Without them a verified-only build sends nothing | None |
| `EXPO_PUBLIC_PRYV_SEALED_POLICY` | The signed release policy | None |
| `EXPO_PUBLIC_PRYV_SEALED_POLICY_URL` | Where to fetch a newer policy. Signatures are checked, so any origin will do. A policy is valid for at most 14 days, so a release needs this | None |
| `EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT` | Test root of a local backend, base64 DER. Development builds only: production builds ignore it. The app then shows a red banner | None |

[Development](DEVELOPMENT.md#verified-only-builds) shows how to fill these from the local backend.

## Redaction

Redaction cannot be switched off. The user chooses which types of data are hidden, in the app.

| Variable | Purpose | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_PII_TEXT_REDACTION_ENGINE` | `model` asks the backend for its optional GLiNER detector, which has to be installed there. Any other value changes nothing | The backend's own setting, normally Presidio |
| `EXPO_PUBLIC_PII_MODEL_SCORE_THRESHOLD` | How certain the `model` detector must be to hide a value, from 0 to 1. The backend treats anything above 0.5 as 0.5. No effect without `model` | The backend's own setting, normally 0.5 |

## Dictation

Speech is turned into text on the phone by one fixed model, `ggml-base.bin` (142 MB). The app refuses
any other file by its SHA-256. To change the model, change `lib/speechToText/voiceModel.ts`. The file is
kept outside phone backups. The browser build has no dictation: review an adapter before adding one.

| Variable | Purpose | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_ASR_MODEL_BASE_URL` | Folder to download the model from | A fixed revision of `ggerganov/whisper.cpp` on Hugging Face |
| `EXPO_PUBLIC_ASR_PRELOAD_ON_START` | `false` downloads the model when dictation is first used, not after the first start | On, also over mobile data |

## Self-test

For the [development self-test](DEVELOPMENT.md#self-test-on-a-phone). Production builds ignore both.

| Variable | Purpose | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_SELF_TEST_TEE_URL` | Local backend to test against | None. Live checks are skipped |
| `EXPO_PUBLIC_SELF_TEST_HARNESS_URL` | Address that receives the results as JSON | None. Results stay on the screen |

## Release gate

`EXPO_PUBLIC_*` values are written into the JavaScript when it is built. `metro.config.js` makes them
part of Metro's cache key, so a warm cache cannot ship another build's values. It also runs
`scripts/check-release-bundle.mjs` on every production bundle for iOS and Android, before Hermes
compiles it. A failed check stops `expo export:embed`, and with it the Xcode or Gradle build. The checks
read minified code, so `ios/.xcode.env` and `plugins/withMinifiedBundle.js` make native builds minify.

Every build needs an HTTPS backend address and a sign-in key, and no placeholder (`example.com`,
`com.example`) in the bundle, `app.json` or the native projects. For a verified-only build the gate
also checks that:

- `isVerifiedOnlyBuild()` and `sealedChannelConfigured()` each resolve, by scope, to a function that only
  returns true and is never reassigned. A same-named inner function does not count.
- Every sealed client is created with `root: <nitro module>.AWS_NITRO_ROOT_G1`, and that export is
  assigned once, from the AWS Nitro Enclaves Root G1 itself, checked by its SHA-256 fingerprint.
- The signers and the policy in the bundle match fixed values: the hashes in a pins file, or else the
  exact `EXPO_PUBLIC_PRYV_SEALED_SIGNERS` and `EXPO_PUBLIC_PRYV_SEALED_POLICY` of the build environment.
- No test root, test-root code or self-test code is present.

| Variable of the build machine | Purpose | Default |
| --- | --- | --- |
| `PRYV_RELEASE_PINS` | Path of the pins file. Setting it without `EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE` stops the build | None. The gate compares with the build environment |

Releases should use a pins file, so that the gate checks fixed values and not its own environment. It
holds the SHA-256 (lowercase hex) of the exact strings in the build:

```sh
printf '{"signersSha256":"%s","policySha256":"%s"}\n' \
  "$(printf %s "$EXPO_PUBLIC_PRYV_SEALED_SIGNERS" | shasum -a 256 | cut -c1-64)" \
  "$(printf %s "$EXPO_PUBLIC_PRYV_SEALED_POLICY" | shasum -a 256 | cut -c1-64)" > release-pins.json
```

Keep the file under review with the release policy, and set `PRYV_RELEASE_PINS=/path/to/release-pins.json`
wherever the release is built: in the shell for a manual export, or in `ios/.xcode.env.local` for Xcode.
To check an exported bundle by hand:

```sh
npx expo export:embed --platform ios --dev false --minify true --reset-cache --entry-file index.js \
  --bundle-output /tmp/pryv-release/main.jsbundle --assets-dest /tmp/pryv-release/assets
npm run release:check-bundle -- --pins release-pins.json /tmp/pryv-release/main.jsbundle
```

Repeat for Android with `--platform android`.

## Reference server

`backend/` reads these from its own environment. They are not part of the app.

| Variable | Purpose | Default |
| --- | --- | --- |
| `HOST`, `PORT` | Address to listen on | `127.0.0.1`, `8787` |
| `CORS_ORIGINS` | Further browser origins, separated by commas | Only port 8081 and 19006 on `localhost` and `127.0.0.1` |
| `BACKEND_RATE_LIMIT_MAX` | Requests per minute and client address | `120` |
| `PRYV_TLS_MODE` | `hybrid-preferred` or `hybrid-only` serves HTTPS with TLS 1.3 | Plain HTTP |
| `PRYV_TLS_CERT`, `PRYV_TLS_KEY` | Certificate and key files. Both are required with a TLS mode | None |

See [the reference listener](POST_QUANTUM.md#exercise-the-reference-listener). Keep model provider,
billing, database and signing secrets out of this app's `.env`: they belong to the backend.
