# Waitlist Endpoint Specification

## Overview

The mobile app is calling a `/waitlist` endpoint that needs to be implemented on the backend. This document specifies what the endpoint should do.

## Issue

The app is currently getting a **404 Not Found** error because the `/waitlist` endpoint doesn't exist on the backend server.

```
ERROR  ❌ [WAITLIST] Server error: {
  "status": 404, 
  "contentType": "text/html; charset=utf-8",
  "body": "Not Found"
}
```

## Required Endpoint

### POST /waitlist

**Purpose:** Add a user to the private beta waitlist

#### Request

**Method:** `POST`

**Query Parameters:**
- `userHash` (string, required) - 64-character hex hash identifying the user

**Headers:**
```
Content-Type: application/json
```

**Body:** None (currently not sending any body, but could be extended)

**Example Request:**
```http
POST /waitlist?userHash=b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac
Content-Type: application/json
```

#### Response

**Success (200 OK):**
```json
{
  "success": true,
  "message": "Successfully added to waitlist",
  "userHash": "b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac",
  "position": 123  // Optional: position in waitlist
}
```

**Already on Waitlist (200 OK):**
```json
{
  "success": true,
  "message": "Already on waitlist",
  "userHash": "b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac",
  "position": 123
}
```

**Error (400 Bad Request):**
```json
{
  "success": false,
  "message": "Invalid user hash",
  "code": "invalid_user_hash"
}
```

**Error (500 Internal Server Error):**
```json
{
  "success": false,
  "message": "Failed to add to waitlist",
  "code": "internal_error"
}
```

## Implementation Notes

### Database Schema (Suggested)

```sql
CREATE TABLE waitlist (
  id SERIAL PRIMARY KEY,
  user_hash VARCHAR(64) NOT NULL UNIQUE,
  email VARCHAR(255),              -- Optional, can be fetched from user table
  created_at TIMESTAMP DEFAULT NOW(),
  notified BOOLEAN DEFAULT FALSE,
  invited_at TIMESTAMP NULL
);

CREATE INDEX idx_waitlist_user_hash ON waitlist(user_hash);
CREATE INDEX idx_waitlist_created_at ON waitlist(created_at);
```

### Logic

1. Validate the `userHash` parameter (64 chars, hex)
2. Check if user exists in the system (optional)
3. Check if user is already on the waitlist
   - If yes, return success with existing position
   - If no, insert new record
4. Calculate position in waitlist (based on created_at)
5. Return success response

### Pseudo Code

```javascript
async function handleWaitlistPost(req, res) {
  const { userHash } = req.query;
  
  // Validate userHash
  if (!userHash || !isValidUserHash(userHash)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid user hash',
      code: 'invalid_user_hash'
    });
  }
  
  try {
    // Check if already on waitlist
    const existing = await db.query(
      'SELECT * FROM waitlist WHERE user_hash = $1',
      [userHash]
    );
    
    if (existing.rows.length > 0) {
      const position = await getWaitlistPosition(userHash);
      return res.status(200).json({
        success: true,
        message: 'Already on waitlist',
        userHash,
        position
      });
    }
    
    // Add to waitlist
    await db.query(
      'INSERT INTO waitlist (user_hash) VALUES ($1)',
      [userHash]
    );
    
    const position = await getWaitlistPosition(userHash);
    
    // Optional: Send confirmation email
    // await sendWaitlistConfirmationEmail(userHash);
    
    return res.status(200).json({
      success: true,
      message: 'Successfully added to waitlist',
      userHash,
      position
    });
    
  } catch (error) {
    console.error('Error adding to waitlist:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to add to waitlist',
      code: 'internal_error'
    });
  }
}

async function getWaitlistPosition(userHash) {
  const result = await db.query(
    `SELECT COUNT(*) as position 
     FROM waitlist 
     WHERE created_at <= (
       SELECT created_at FROM waitlist WHERE user_hash = $1
     ) AND notified = FALSE`,
    [userHash]
  );
  return parseInt(result.rows[0].position);
}
```

## Testing the Endpoint

### Using curl:

```bash
# Add to waitlist
curl -X POST "https://your-backend.com/waitlist?userHash=b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac" \
  -H "Content-Type: application/json"

# Expected response:
# {
#   "success": true,
#   "message": "Successfully added to waitlist",
#   "userHash": "b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac",
#   "position": 1
# }
```

### Using the mobile app:

Once implemented, the app will automatically call this endpoint when users press the "Get on the Waitlist" button on the beta-waitlist screen.

## Current Mobile Implementation

The mobile app is calling the endpoint from:

**File:** `app/beta-waitlist.tsx`

```typescript
const url = buildTeeEnclaveUrl(`/waitlist?userHash=${userHash}`);

const response = await fetch(url, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
});
```

## Related Files

- `app/beta-waitlist.tsx` - Mobile screen that calls this endpoint
- `constants/api.ts` - API configuration and URL building
- `docs/API_PARAMETER_REFERENCE.md` - Reference for other API endpoints

## Next Steps

1. Implement the `/waitlist` POST endpoint on the backend
2. Create the `waitlist` database table
3. Test with curl to verify it works
4. Test with the mobile app
5. (Optional) Implement email notifications when users join the waitlist
6. (Optional) Implement admin endpoint to manage waitlist (approve users, send invites)

## Questions?

If you need clarification on the expected behavior or want to modify the API contract, please update this document and the mobile implementation accordingly.

