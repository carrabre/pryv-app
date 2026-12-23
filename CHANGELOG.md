# Changelog

## Unreleased

- Prepared a clean public source snapshot.
- Restored Pryv's bundle identifier, Expo project, API addresses and links. Production
  builds refuse placeholders, a missing backend address and a missing sign-in key.
- Sign-in uses Clerk (email code, Google or Apple) instead of a wallet. Accounts from
  before are not linked to it yet: their users would find an empty account.
- Chats and keys: an answer is kept until it is saved, also after a lost connection, a
  storage error, an app switch or "New chat". Cancelling an edit restores the
  conversation, and an edited question replaces the turns after it only once its answer is
  complete: Stop deletes nothing. Moving chats to an account key goes on when its panel
  closes, and a new recovery key can be created. The app says when only this phone can open
  the chats, and before an edit is sent, how many later messages it replaces.
- Chats from before encrypted storage: once they open with an account key, the app compares
  every readable original on the server with its encrypted copy and deletes it. Retiring the
  device key compares them too; until now it deleted them unchecked. If one chat cannot be
  read, the chat list names it.
- Answers: images are never loaded, real values never enter a link address, and links ask
  before they open.
- Preview: five new types are hidden by default (passwords and keys, user names, national
  IDs, license plates, MAC addresses). Links and earlier messages that go out are shown.
  The strictness control is gone. A refused preview says why, such as a text that is too
  long.
- A value that was hidden earlier in an encrypted chat stays hidden when a later question or
  table repeats it, and keeps its label.
- Models: Claude Opus 5.6 and Sonnet 5.6, Gemini Helium and Gemini 3.5 Flash-Lite are new. Thinking
  levels are those that the provider has, with "Max" for all OpenAI models. "None" is gone:
  it sent no setting, and the model still thought, at a level of the provider's choice. The app
  now starts with "Low", as the web does. Older saved models no longer lead to more expensive ones.
- Release builds work again: Xcode and Gradle now minify the bundle, without which the release gate
  refused every one of them. CI builds the release app for both systems, starts it and runs the self-test in it.
- The app asks for less. On Android it no longer declares the camera, storage, notifications, drawing over
  other apps, starting with the phone, and Google Play billing, which it does not use. On iPhones it no
  longer asks a Google server every minute whether the internet works, and release builds no longer carry
  the exception for plain HTTP on the local network.
- Verified-only builds never store an answer that was stopped.
- Verified-only builds accept the evidence of current AWS enclaves. AWS has written it in a
  slightly different form since 2025, and the app refused it. When a server cannot be
  verified, the chat says so and that nothing was sent to it, instead of "Generation failed".
- The voice model is pinned by its digest. The app no longer asks for notifications.
- Removed generated build output, internal documentation, private screenshots,
  historical brand artwork, and local developer state.
- Added public setup, architecture, security, support, and contribution
  documentation, from a clone to a chat with a local backend. It says what Clerk is trusted
  with and lists the store answers that only the owner can give.

No public release has been published.
