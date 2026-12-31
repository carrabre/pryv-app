# Pryv Mobile

Pryv Mobile is an Expo/React Native chat client. It signs users in with Clerk, streams
answers, keeps an encrypted chat history, turns speech into text on the phone, and sells
subscriptions. The backend redacts each question, and the app shows the redacted text for
approval before the question goes to a model.

> [!TIP]
> [Try Pryv web chat free](https://www.pryv.ai/hosted) without an account. [Individual web plans](https://www.pryv.ai/hosted#compare-plans) start at $10 a month.
>
> **For teams** — [Test redaction on a sample email](https://www.pryv.ai/enterprise?utm_source=github&utm_medium=referral&utm_campaign=pryv_app#try-redaction) or [review the $500 reservation](https://www.pryv.ai/enterprise?utm_source=github&utm_medium=referral&utm_campaign=pryv_app#reserve) for a dedicated Pryv instance. It’s fully refundable before launch. The reservation gives no immediate access. We haven’t set a launch date or ongoing price.

The source is public, but the project has no software license yet. It is not open source:
nothing may be reused or redistributed until the owner adds a `LICENSE` file.

## What is here

- The Expo client for iOS and Android. It also builds for the browser, for
  [interface work only](docs/DEVELOPMENT.md#browser).
- `backend/`: a small reference server with mock answers, for streaming tests. Nobody can sign
  in to it.
- Unit tests and CI configuration.

The real backend is [pryv-tee](https://github.com/carrabre/pryv-tee): sign-in checks,
redaction, model providers, chat storage and billing. The quick start runs it on your machine.

Signing teams, provisioning profiles, sign-in keys and service credentials are not in this
repository. The bundle identifier, Expo project, API addresses and links are Pryv's own, so a
redistributed app needs its own ([deployment](docs/DEPLOYMENT.md)).

## Quick start

From a clone to a chat with a local backend. You need:

- Node.js 22 and npm 10 or newer
- for iOS: Xcode 16 to 26 with an iOS Simulator, and CocoaPods. An app built with Xcode 27 does not
  start ([why](docs/DEPLOYMENT.md#build-a-release))
- for Android: JDK 17 and the Android SDK ([versions](docs/DEVELOPMENT.md#android))
- for the backend: Python 3.12. To attach pictures and PDFs, also ExifTool
- a free [Clerk](https://clerk.com) account. It is the only account you need.

On a Mac, `brew install python@3.12 cocoapods exiftool` covers what does not come with
Xcode and Node.js.

**1. Get both repositories**, next to each other:

```bash
git clone https://github.com/carrabre/pryv-app.git
git clone https://github.com/carrabre/pryv-tee.git
```

**2. Create a Clerk application** and set it up as described under
[sign-in](docs/CONFIGURATION.md#sign-in). You need three public values from it: the publishable
key, the instance URL and the PEM public key.

**3. Start the backend** and leave it running:

```bash
cd pryv-tee
make setup
export CLERK_ISSUER=https://your-instance.clerk.accounts.dev
export CLERK_JWT_PUBLIC_KEY="$(cat path/to/clerk-public-key.pem)"
.venv/bin/python scripts/dev/sealed_local_server.py --stub-providers
```

`make setup` creates `.venv`, installs the packages and downloads the models that read pictures
(105 MB), once. The server listens on `http://127.0.0.1:8787`. Without the two `CLERK_` variables it
refuses every sign-in. Chats are kept in memory and are gone when it stops, and every account has a
Pro plan.

**4. Install the app**, in a second terminal:

```bash
cd pryv-app
npm ci
cp .env.example .env
```

Set `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` in `.env`. The backend address there fits the iOS
Simulator. For anything else, change `EXPO_PUBLIC_TEE_ENCLAVE_URL`:

| The app runs on | Address |
| --- | --- |
| iOS Simulator | `http://127.0.0.1:8787` |
| Android emulator | `http://10.0.2.2:8787` |
| A phone on the same network | `http://<your computer's address>:8787`, for example `http://192.168.1.20:8787`. Start the backend with `--host 0.0.0.0` |

**5. Build the app and start it:**

```bash
npm run ios      # or: npm run android
```

This builds the development client, installs it and starts Metro. From then on `npm start` is
enough, until native code, a plugin or a native dependency changes. Restart Metro after a
change to `.env`.

**6. Chat.** Sign in with an email code. In a Clerk development instance any address with
`+clerk_test`, such as `jane+clerk_test@example.com`, works with the code `424242`, and no email
is sent. Ask something with a name in it, look at the preview and press **Approve & Send**. The
answer starts with "Local stub reply" and repeats the question as a model would have
received it, with the names filled in again on the phone.

If it does not work, see [troubleshooting](docs/TROUBLESHOOTING.md).

## Services

| Service | Needed for | Without it |
| --- | --- | --- |
| Clerk (free) | Signing in | The app stops at start: `Missing EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` |
| A model provider | Real answers | The local backend repeats the redacted question |
| Pinata | Chats that outlive the local backend | Chats are kept in memory |
| Stripe | Buying a plan on Android and in the browser | Every local account has a Pro plan |
| Apple Developer Program | A real iPhone, in-app purchases, TestFlight | The Simulator works |
| Expo account | EAS cloud builds | Local builds work |

For real answers, start the local backend without `--stub-providers` and with the key of a
provider in its environment: `OPENAI_API_KEY`, `CLAUDE_API_KEY`, `GOOGLE_API_KEY` or
`XAI_API_KEY`. Provider keys belong to the backend, never to this app.

Without any account you can run the checks below and the reference server
(`npm --prefix backend run dev`). The app itself does not start without a Clerk key.

## Checks

```bash
npm ci
npm --prefix backend ci
npm run check
```

`npm run check` runs the type check, the linter, the app's tests and the reference server's
tests. They need no `.env`, account or network. Single steps: `npm run typecheck`,
`npm run lint`, `npm test`, `npm --prefix backend run check`.

## Documentation

- [Configuration](docs/CONFIGURATION.md): sign-in with Clerk and every variable
- [Architecture and trust boundaries](docs/ARCHITECTURE.md)
- [Development](docs/DEVELOPMENT.md)
- [Deployment, billing and store forms](docs/DEPLOYMENT.md)
- [Transport, verified-only builds and offline recovery](docs/POST_QUANTUM.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Support policy](SUPPORT.md)

## Privacy and security limits

- **The backend sees the original text and files.** Redaction runs there, not on the phone. It
  is best-effort and can miss personal data.
- **Other services see data too.** Clerk handles sign-in. The model provider receives the
  redacted question. Stripe or Apple handles payment. The voice model is downloaded from
  Hugging Face, which sees the phone's IP address. Speech itself stays on the phone.
- **Chats open only with a key the user holds.** Until the user creates an account key, that
  key exists on one phone only. Losing the phone then loses the chats.
- **Accounts from before Clerk are not linked yet.** Someone who used Pryv with a wallet gets a
  new, empty account ([details](docs/CONFIGURATION.md#what-clerk-is-trusted-with)).
- **On Android, plans are sold through Stripe today.** Whether Google Play allows that has to be
  checked before a Play release ([billing](docs/DEPLOYMENT.md#billing)).
- **`EXPO_PUBLIC_*` values are public.** They are part of the app. Never put a secret there.

The reference server in `backend/` has no sign-in and keeps everything in memory. Do not expose
it to a network.

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Third-party
and trademark information is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

No software license has been selected. Choosing one and confirming the copyright holder are
required before anyone may reuse this code.
