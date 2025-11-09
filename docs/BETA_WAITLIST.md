# Private Beta Waitlist

This document describes the private beta waitlist feature and its backend requirements.

## Overview

The private beta waitlist is a blocking screen that appears after user authentication. It prevents users from accessing any app features until the feature is removed from the codebase. Users can join the waitlist, and their information is stored in the backend database.

## Frontend Implementation

### Files Created/Modified

1. **app/beta-waitlist.tsx** - New screen component
   - Displays "We're in Private Beta" message
   - Shows user's email address (from `user.email`)
   - Provides "Get on the Waitlist" button
   - Handles waitlist submission with loading and error states
   - Shows success confirmation after joining

2. **app/_layout.tsx** - Navigation routing
   - Updated to redirect authenticated users to `/beta-waitlist` instead of `/chat`
   - Added Stack.Screen for beta-waitlist route

3. **app/login.tsx** - Login flow
   - Updated redirect destination from `/chat` to `/beta-waitlist`

4. **constants/api.ts** - API endpoints
   - Added `waitlist: '/waitlist'` to API_ENDPOINTS

## Backend Requirements

### New Endpoint: POST /waitlist

**Description:** Adds a user to the private beta waitlist.

**Method:** `POST`

**Query Parameters:**
- `userHash` (required) - The hashed user ID from the authenticated user

**Example Request:**
```
POST /waitlist?userHash=a1b2c3d4e5f6...
Content-Type: application/json
```

**Success Response (200):**
```json
{
  "success": true,
  "message": "Successfully added to waitlist"
}
```

**Error Response (400):**
```json
{
  "success": false,
  "message": "Error message here"
}
```

### Database Schema Changes

Add a new field to the user schema:

```typescript
interface User {
  id: string;
  walletAddress: string;
  email?: string;
  tier: 'free' | 'basic' | 'pro';
  usdLeftInPeriod: number;
  createdAt: number;
  onWaitlist: boolean;  // NEW FIELD
}
```

### Implementation Requirements

1. **User Validation**
   - Verify the `userHash` parameter is provided
   - Validate the user exists in the database
   - Handle cases where user email might not be available

2. **Waitlist Logic**
   - Set `onWaitlist: true` for the user
   - Store or update the user's email if available
   - Handle duplicate submissions gracefully (idempotent)

3. **Response Handling**
   - Return success status with appropriate message
   - Return error status if validation fails or database error occurs

### Example Backend Implementation (Node.js + Express)

```typescript
import { Router } from 'express';
import { getUserByHash, updateUser } from './database';

const router = Router();

router.post('/waitlist', async (req, res) => {
  try {
    const { userHash } = req.query;
    
    if (!userHash || typeof userHash !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'User hash is required'
      });
    }
    
    // Get user from database
    const user = await getUserByHash(userHash);
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    
    // Update user to be on waitlist
    await updateUser(userHash, {
      onWaitlist: true
    });
    
    console.log(`✅ [WAITLIST] User added to waitlist: ${user.email || user.walletAddress}`);
    
    return res.status(200).json({
      success: true,
      message: 'Successfully added to waitlist'
    });
    
  } catch (error) {
    console.error('❌ [WAITLIST] Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
});

export default router;
```

## User Flow

1. User opens app
2. User signs in with wallet (Google, Apple, Email, etc.)
3. App redirects to `/beta-waitlist` screen
4. User sees their email and "Get on the Waitlist" button
5. User clicks button
6. Frontend sends POST request to `/waitlist?userHash={userHash}`
7. Backend validates user and sets `onWaitlist: true`
8. Frontend shows success message
9. User remains on screen (blocked from accessing app)

## Removing the Waitlist Feature

When ready to let users access the app:

1. Update `app/_layout.tsx` - Change redirect from `/beta-waitlist` back to `/chat`
2. Update `app/login.tsx` - Change redirect from `/beta-waitlist` back to `/chat`
3. Optionally delete `app/beta-waitlist.tsx`
4. Optionally remove the Stack.Screen from `app/_layout.tsx`

## Notes

- The screen is completely blocking - users cannot navigate to any other part of the app
- Users can only join the waitlist; there's no way to access features until code is changed
- The email displayed comes from the user's authentication method (if they signed up with email/social login)
- Users who sign up with MetaMask or other wallet-only methods may not have an email displayed

