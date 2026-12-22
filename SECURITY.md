# Security policy

## Supported versions

Security fixes are made on the latest `main` branch and reach the store versions
with their next release.

## Reporting a vulnerability

Do not open a public issue, discussion or pull request for a suspected vulnerability. Use GitHub's private
form: open this repository's **Security** tab and choose **Report a vulnerability** ([direct
link](https://github.com/carrabre/pryv-app/security/advisories/new)). Only the maintainers can read what you
send.

Include the affected commit or version, impact, reproduction steps, and any suggested mitigation. Remove
session tokens, signatures, account identifiers, chat content, store receipts, and other personal data.

The maintainers will acknowledge a complete report as soon as practical, investigate it, and coordinate
disclosure after a fix or mitigation is available.

## Security boundaries

[Architecture](docs/ARCHITECTURE.md#trust-boundaries) says whom the app trusts with what.

The server in `backend/` is a local development reference. It has no sign-in, billing
or privacy boundary. A successful test run is not evidence that a deployment is secure
or compliant. The backend of the real service is
[pryv-tee](https://github.com/carrabre/pryv-tee), which has its own security policy.
