# Account Deletion Implementation

**Last Updated:** December 2025  
**Owner:** Mobile team

This document explains how the "Delete Account" capability was implemented in the Expo app following the December 2025 Pryv TEE deletion guide.

---

## Overview

We expose the backend `DELETE /account` endpoint through a typed service and surface it in the Manage → Account section as a dedicated danger zone. The UI warns users about irreversible data loss, confirms intent, and summarizes the deletion result. Upon success we clear local storage, disconnect the wallet, and route back to the login screen.

---

## Key Files

| File | Purpose |
| --- | --- |
| `services/accountDeletion.ts` | Typed API client (`deleteUserAccount`, helpers, error mapper). |
| `components/DeleteAccountButton.tsx` | Reusable button component that follows the guide’s UX (warnings, alerts, progress). |
| `app/manage.tsx` | Integrates the new component inside the Account accordion, adds cleanup logic, and ensures logout after deletion. |

---

## Flow Details

1. **User ID Source** – We reuse the hashed `userHash` provided by `AccountProvider`. The button is disabled until this ID is available to prevent malformed requests.
2. **Confirmation UX** – Tapping the button opens an `Alert` describing the irreversible action. Users must explicitly choose “Delete Forever”.
3. **API Request** – `deleteUserAccount` builds the TEE enclave URL via `buildTeeEnclaveUrl('/account')`, enforces the `"DELETE"` confirmation token, and validates the 64-char hash before sending the `DELETE` request.
4. **Success Handling** – As soon as the backend confirms `success: true` we clear `AsyncStorage`, disconnect the wallet, and redirect to `/login`, then show a summary alert (chats removed, subscription removed, etc.) so the user knows what was deleted.
5. **Partial Failures** – If the API returns `success: false` but responds with 200, we surface the returned `errors[]`, keep the user signed in, and prompt them to contact support.
6. **Error Handling** – Network/server/validation errors are normalized via `handleDeleteAccountError` to keep alerts user-friendly.

---

## Testing Checklist

1. **Environment** – Ensure `EXPO_PUBLIC_TEE_ENCLAVE_URL` points to a backend that implements `DELETE /account`.
2. **Happy Path**
   - Sign in to populate `userHash`.
   - Navigate to **Manage → Account → Delete account**.
   - Confirm deletion.
   - Verify alert summary reflects backend response and that you are redirected to the login screen.
3. **Missing User Hash**
   - Start from a session without a wallet/account.
   - Confirm the button stays disabled and helper text instructs users to connect a wallet.
4. **Network Failure**
   - Disable connectivity and attempt deletion; expect a “Network error…” alert.
5. **Partial Deletion**
   - Simulate backend returning `success: false` with `errors`. UI should show the error text and keep the user signed in.

---

## Additional Notes

- The helper clears the entire `AsyncStorage` namespace after deletion. If you need more granular cleanup in the future (e.g., retain feature flags), update `performLocalLogout`.
- The component is standalone and can be reused elsewhere if we ever expose deletion outside the Manage screen.
- Logging intentionally avoids printing the hashed user ID in release builds; keep the guardrails if you expand telemetry.

For backend changes or endpoint details, refer back to the official Pryv Account Deletion Guide. Contributions or issues can be tracked under the “Account Deletion” label in Linear.

