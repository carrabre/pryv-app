# Backend Subscription Tier Sync Guide

Context:
- Mobile shows entitlement tier `pro` (Apple) from `/api/mobile/subscription-status`.
- `/user` payload still returns `tier: free` for the same wallet/userHash.
- UI now logs a warning: `Tier mismatch: entitlement vs user payload` with `entitlementTier: pro`, `entitlementProvider: apple`, `entitlementStatus: active`, `userTier: free`, `subscriptionUpdatedAt: 1765047142885`, `walletAddress`, and `userHash`.

Problem:
- The subscription-status endpoint and the user endpoint are inconsistent. The user doc drives `user.tier`, while the entitlement comes from subscription-status. If they differ, the app warns and shows the effective entitlement, but the banner/mismatch persists.

What the backend should do:
1) Keep `/user` tier in sync with subscription entitlements.
   - When subscription-status returns `has_subscription: true` and `provider: apple|stripe` with `status: active|trialing`, set `user.tier` to the entitlement tier (e.g., `pro`).
   - Also persist `maxUsdSpent` / usage limits to align with the paid tier.
2) Update the user record on plan change/renewal:
   - On Apple/Stripe webhooks (or your internal processing), write the new tier to the user record and bump `updated_at`/`plan_changed_at`.
3) Clear stale entitlements on cancellation/expiry:
   - When `status` becomes canceled/expired, downgrade `user.tier` to `free` and reset limits.
4) Ensure both endpoints agree:
   - `/api/mobile/subscription-status` and `/user` should both reflect the same tier/provider/status for the same wallet/userHash.
   - If subscription-status reports `pro`, `/user` must also return `tier: pro` (and vice versa).
5) Validate with the sample identifiers seen in logs:
   - wallet: `0x0000000000000000000000000000000000000008`, userHash: `0be0f222077b33c6056726ace52cd55f901c7aba85f59787c5b3b9c11c3f9cb3`
   - subscription-status currently returns Apple `pro` active with `updated_at: 1765047142885`; `/user` returns `tier: free`.

Acceptance check:
- For a paid subscriber, both `/user` and `/api/mobile/subscription-status` return `tier: pro` (provider/status aligned).
- For a free user, both endpoints return `tier: free` and no active entitlement.
- After a plan change, `/user` updates promptly (same tier as entitlement) and no mismatch warnings appear in the client logs.

