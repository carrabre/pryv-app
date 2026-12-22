# Architecture

## Components

The repository contains two runtime components:

1. An Expo/React Native client in `app/`, `components/`, `hooks/`, `lib/`, `providers/`,
   `screens/`, `services/`, `subscriptions/` and `utils/`.
2. A local reference Express backend in `backend/`, for streaming tests.

The real backend is [pryv-tee](https://github.com/carrabre/pryv-tee). It checks sign-in,
redacts, calls the model providers, stores chats and handles billing.

The client owns navigation, local UI state, Clerk sign-in, request signing with a
device key, attachment preparation, the redaction preview, streaming, subscription
UI, and encryption of saved chats. The reference backend simulates asynchronous model
work, NDJSON streaming, in-memory chat history, and resume behavior.

## Data flow

```text
User
  -> Expo client
      -> Clerk (sign-in)
      -> configured backend (original text and files)
          -> model provider (redacted text and files)
          -> storage provider (encrypted chats), Stripe, Apple
      -> Hugging Face (download of the voice model)
      -> Apple on iPhones, Stripe on Android and in the browser (payment)
```

Speech is turned into text on the phone. The app contains no analytics or crash service
and does not register for push notifications.

The reference backend does not call a model provider. It returns a mock response and
stores development state in memory.

## Trust boundaries

- `EXPO_PUBLIC_*` configuration and all client code are public.
- The configured backend receives the original prompts and attachments, account
  identifiers, signatures and purchase data. A default build does not check what runs
  there, so it trusts the operator. A [verified-only build](POST_QUANTUM.md#request-boundaries)
  sends prompts only to an enclave it has verified.
- Clerk, Stripe, Apple, Hugging Face and the model providers are separate processors
  governed by their own terms and controls.
- Redaction runs on the configured backend, not in the app. It is best-effort and
  can miss sensitive content.
- Clerk decides who may enrol a device key. Whoever controls it, or a user's email,
  Google or Apple account, can act as that user but cannot decrypt saved chats. See
  [what Clerk is trusted with](CONFIGURATION.md#what-clerk-is-trusted-with).
- The model, or a page it read, chooses the links and images in an answer. The app
  never loads an image of an answer, puts real values back only into visible text and
  code, and shows a link's whole address before it opens it.
- Encrypted-history code protects only the flows that actually use it; it does
  not make every request end-to-end encrypted.

## Saved chats and their keys

- The app alone stores an encrypted chat, after the answer has arrived. It keeps the
  request until the chat is saved, tries again after a storage error, and continues
  when the chat is opened again. A first question whose answer was interrupted is in
  the chat list, too.
- Until the user creates an account key, only a key on this phone opens the chats. The
  chat list suggests an account key from the first stored chat on. Signing out says so
  when the phone holds the only copy of a key.
- Moving chats to an account key goes on when its panel closes. The copies under the
  device key are deleted only after the chat list and every chat opened with the
  account key.
- Temporary copies of picked files and recordings are deleted once they are read, at
  launch and at sign-out.

## Production work not included

The reference backend has none of what a real service needs: authenticated
endpoints, signature validation, authorization, durable storage, deletion and
billing verification. `pryv-tee` implements the server side. Its operator still has
to provide key management, retention policies, backups, monitoring with privacy-safe
logs, incident response, and a security review of each provider.
