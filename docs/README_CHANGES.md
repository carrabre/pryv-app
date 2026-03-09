# README Overhaul Notes

This file summarizes what the README refresh changed and why.

## Goals of the refresh

- Replace stale product descriptions with the current app behavior.
- Split the oversized root handbook into a cleaner top-level README plus focused docs.
- Align README content with the current chat, billing, PII, and speech-to-text implementation.

## Main documentation corrections

### Product and UI

- Removed outdated claims that the manage screen still includes a rewards section.
- Added the current chat-history behavior, including pinning and optimistic refreshes.
- Documented the current PII approval flow and the `Don't show again` control in the preview modal.

### Billing

- Updated subscription docs to reflect the Apple-IAP-on-iOS and Stripe-elsewhere selection model.
- Added current entitlement terminology used by `subscriptions/entitlement.ts`.
- Clarified that Stripe redirect handling returns users to the app and triggers a status refresh.

### Backend and auth

- Reframed signed headers as the preferred auth transport.
- Kept legacy auth/query behavior documented only as compatibility behavior, not best practice.
- Clarified the limited scope of the reference backend in `backend/`.

### Speech-to-text

- Expanded the model-hosting README so native and web hosting expectations are both documented.
- Reinforced that large binaries should not be committed to the repository.

## Updated files

- `README.md`
- `docs/CHAT_AUTH_RETRIEVAL_EXTERNAL_README.md`
- `docs/README_CHANGES.md`
- `docs/readmes/public-models/README.md`
- `docs/README_FROM_SCRATCH.md`
- `docs/TEE_BACKEND_README.md`
- `docs/SUBSCRIPTION_REDIRECT_README.md`
- `docs/readmes/backend/README.md`

## Follow-up suggestion

The broader `docs/` folder still contains older implementation notes. If needed, the next pass should consolidate archived docs, remove duplicate contracts, and add a single docs index page.
