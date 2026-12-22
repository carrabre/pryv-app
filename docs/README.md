# Documentation

Start with the [quick start](../README.md#quick-start): from a clone to a chat with a local
backend.

- [Configuration](CONFIGURATION.md): sign-in with Clerk, what Clerk is trusted with, and
  every variable with its default
- [Development](DEVELOPMENT.md): iOS, Android, browser, verified-only builds, self-test, tests
- [Troubleshooting](TROUBLESHOOTING.md)
- [Architecture](ARCHITECTURE.md): data flow, trust boundaries, saved chats and their keys
- [Transport, verified-only builds and offline recovery](POST_QUANTUM.md)
- [Deployment](DEPLOYMENT.md): releases, billing, store texts and privacy forms
- [Open-source release checklist](OPEN_SOURCE_RELEASE.md)

The backend has its own documentation in [pryv-tee](https://github.com/carrabre/pryv-tee),
including the specification of the sealed channel (`docs/SEALED_INFERENCE.md`) and of
encrypted chats (`docs/ENCRYPTED_CHAT_V2.md`).
