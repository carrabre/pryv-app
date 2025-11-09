# Waitlist Configuration Guide

## Overview

The app includes an optional **beta waitlist screen** that can be shown to users after they sign in. This feature is controlled by an environment variable and requires a backend endpoint to function.

## Environment Variable

### `EXPO_PUBLIC_WAITLIST_ENABLED`

Controls whether the waitlist feature is active.

**Values:**
- `true` - Enable waitlist screen (users see waitlist after login)
- `false` or omitted - Disable waitlist (users go directly to chat after login)

**Default:** `false`

## Setup

### 1. Create `.env` File

Create a `.env` file in the root directory (copy from `.env.example`):

```bash
cp .env.example .env
```

### 2. Configure the Environment Variable

```bash
# .env file

# Backend URL (required)
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend-url.com

# Waitlist feature (optional)
EXPO_PUBLIC_WAITLIST_ENABLED=true  # or false
```

### 3. Restart the Development Server

After changing environment variables, restart Expo:

```bash
# Stop the current server (Ctrl+C), then:
npx expo start --clear
```

## User Flow

### With Waitlist Enabled (`EXPO_PUBLIC_WAITLIST_ENABLED=true`)

```
Login Screen
    ↓ (user signs in)
Beta Waitlist Screen
    ↓ (user clicks "Get on the Waitlist")
    ↓ (POST /waitlist request)
    ↓ (shows "You're on the list!" message)
    ↓ (user manually navigates to chat or waits for approval)
Chat Screen
```

### With Waitlist Disabled (`EXPO_PUBLIC_WAITLIST_ENABLED=false`)

```
Login Screen
    ↓ (user signs in)
Chat Screen  (direct access)
```

## Implementation Details

### Routing Logic

The routing logic is in `app/_layout.tsx`:

```typescript
import { WAITLIST_ENABLED } from '@/constants/api';

// After successful authentication:
if (WAITLIST_ENABLED) {
  router.replace('/beta-waitlist');  // Show waitlist
} else {
  router.replace('/chat');            // Skip to chat
}
```

### Authentication Requirements

The waitlist screen has **built-in authentication checks**:

1. **Redirects to login** if user is not authenticated
2. **Redirects to chat** if waitlist is disabled
3. **Blocks rendering** until authentication is confirmed

From `app/beta-waitlist.tsx`:

```typescript
// Redirect to login if not authenticated
useEffect(() => {
  if (!isAuthenticated) {
    console.log('🔒 [WAITLIST] Not authenticated, redirecting to login');
    router.replace('/login');
  }
}, [isAuthenticated]);

// Redirect to chat if waitlist is disabled
useEffect(() => {
  if (isAuthenticated && !WAITLIST_ENABLED) {
    console.log('⚠️ [WAITLIST] Waitlist disabled, redirecting to chat');
    router.replace('/chat');
  }
}, [isAuthenticated]);

// Don't render if not authenticated or waitlist disabled
if (!isAuthenticated || !WAITLIST_ENABLED) {
  return null;
}
```

## Backend Requirements

### When Waitlist is Enabled

You **must** implement the `/waitlist` POST endpoint on your backend. See `docs/WAITLIST_ENDPOINT_SPEC.md` for the full specification.

**Quick Reference:**

```http
POST /waitlist?userHash={userHash}
Content-Type: application/json

Response (200 OK):
{
  "success": true,
  "message": "Successfully added to waitlist",
  "userHash": "...",
  "position": 123
}
```

### When Waitlist is Disabled

No backend endpoint is required. The app skips the waitlist screen entirely.

## Use Cases

### 1. Development/Testing (Waitlist Disabled)

```bash
# .env
EXPO_PUBLIC_WAITLIST_ENABLED=false
```

- Users go straight to chat after login
- No backend endpoint needed
- Faster testing and development

### 2. Private Beta (Waitlist Enabled)

```bash
# .env
EXPO_PUBLIC_WAITLIST_ENABLED=true
```

- Users see waitlist screen after login
- Backend collects waitlist signups
- Admin can manually approve users
- Controlled rollout of access

### 3. Public Launch (Waitlist Disabled)

```bash
# .env
EXPO_PUBLIC_WAITLIST_ENABLED=false
```

- Remove the gate, give everyone access
- No waitlist screen shown
- Direct access to chat

## Troubleshooting

### Issue: Waitlist screen shows 404 error

**Solution:** The backend `/waitlist` endpoint is not implemented yet.

- **Option 1:** Implement the endpoint (see `docs/WAITLIST_ENDPOINT_SPEC.md`)
- **Option 2:** Disable the waitlist feature:
  ```bash
  EXPO_PUBLIC_WAITLIST_ENABLED=false
  ```

### Issue: Changes to .env not taking effect

**Solution:** Restart Expo with cache clearing:

```bash
npx expo start --clear
```

### Issue: User can access waitlist screen without authentication

**Solution:** This should not happen due to the built-in checks. If it does:

1. Check that `AccountProvider` is properly wrapping the app in `app/_layout.tsx`
2. Verify that `isAuthenticated` is being set correctly
3. Check the console logs for authentication state changes

### Issue: User is stuck on waitlist screen

**Solution:** 

- If waitlist is enabled: They need to click "Get on the Waitlist" button
- If waitlist should be disabled: Set `EXPO_PUBLIC_WAITLIST_ENABLED=false`
- If backend endpoint is not ready: Temporarily disable waitlist feature

## Testing

### Test Authentication Protection

1. Open the app (not logged in)
2. Manually navigate to `/beta-waitlist`
3. **Expected:** Should redirect to `/login`

### Test Waitlist Enabled

1. Set `EXPO_PUBLIC_WAITLIST_ENABLED=true`
2. Restart app with `npx expo start --clear`
3. Sign in
4. **Expected:** Should see waitlist screen

### Test Waitlist Disabled

1. Set `EXPO_PUBLIC_WAITLIST_ENABLED=false`
2. Restart app with `npx expo start --clear`
3. Sign in
4. **Expected:** Should go directly to chat screen

## Related Files

| File | Purpose |
|------|---------|
| `constants/api.ts` | Defines `WAITLIST_ENABLED` constant |
| `app/_layout.tsx` | Routing logic based on waitlist flag |
| `app/beta-waitlist.tsx` | Waitlist screen implementation |
| `docs/WAITLIST_ENDPOINT_SPEC.md` | Backend API specification |
| `.env.example` | Example environment variables |

## Questions?

If you need to modify the waitlist behavior:

1. **Change routing:** Edit `app/_layout.tsx`
2. **Change UI:** Edit `app/beta-waitlist.tsx`
3. **Add new env variables:** Add to `constants/api.ts` and document here

