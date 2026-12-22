# Contributing

Thanks for contributing to Pryv Mobile. Keep changes focused, testable, and
safe for a public repository.

## Set up

Follow the [quick start](README.md#quick-start). For the checks, install the packages
of the reference server too: `npm --prefix backend ci`. If you use `nvm`, run `nvm use`.
Keep the backend on loopback or in your own network, and use made-up data.

The checked-in iOS project is the native source of truth. Do not run `expo prebuild --clean` unless the change deliberately regenerates native files and the resulting diff is reviewed.

## Before opening a pull request

Run the full check suite:

```bash
npm run check
```

For a user-facing change, also exercise the affected flow on the relevant platform. Never include real account identifiers, session tokens, signatures, chat content, store receipts, credentials, or unsanitized screenshots in tests, issues, documentation, or pull requests.

## Pull requests

- Explain the problem and the chosen behavior.
- Add or update tests when behavior changes.
- Keep refactors separate from unrelated feature work when practical.
- Update `.env.example` and the relevant docs when configuration changes.
- Confirm you have the right to contribute all code and assets in the change.

Do not submit code or assets copied from a private repository, customer project,
or source with incompatible terms. A project license and contribution terms must
be selected before the repository accepts public contributions.

## Security

Do not open a public issue for a suspected vulnerability. Follow [SECURITY.md](./SECURITY.md).
