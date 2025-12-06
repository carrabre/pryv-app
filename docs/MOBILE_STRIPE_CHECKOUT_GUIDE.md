# Mobile Stripe Checkout Flow Setup Guide

> **Complete guide for implementing Stripe subscriptions in a mobile application using wallet-based authentication**

This guide shows you how to integrate Stripe checkout sessions in your mobile app (React Native/Expo or other platforms) using the existing backend infrastructure. The implementation uses wallet signature-based authentication instead of cookies, making it perfect for native mobile apps.

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Prerequisites](#prerequisites)
4. [Backend Setup](#backend-setup)
5. [Mobile Implementation](#mobile-implementation)
6. [Authentication Flow](#authentication-flow)
7. [Creating Checkout Sessions](#creating-checkout-sessions)
8. [Deep Link Handling](#deep-link-handling)
9. [Subscription Status](#subscription-status)
10. [Webhook Configuration](#webhook-configuration)
11. [Testing](#testing)
12. [Troubleshooting](#troubleshooting)

---

## Overview

This implementation allows mobile users to:
- Create Stripe checkout sessions using wallet signatures
- Complete payments in a web browser or in-app browser
- Return to the app via deep links
- Check subscription status
- Manage subscriptions via Stripe Customer Portal

### Key Features

✅ **No Cookies Required**: Uses wallet signature authentication  
✅ **Cross-Platform**: Works with React Native, Flutter, native iOS/Android  
✅ **Secure**: Message signing ensures user owns the wallet  
✅ **Simple**: Minimal backend changes required  
✅ **Stripe Standard**: Uses standard Stripe Checkout Sessions

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                       Mobile App                             │
│  ┌────────────────┐         ┌──────────────────┐            │
│  │ Wallet Connect │────────▶│ Sign Auth Message│            │
│  └────────────────┘         └──────────────────┘            │
│                                      │                       │
│                                      ▼                       │
│  ┌──────────────────────────────────────────────┐           │
│  │ POST /api/mobile/subscribe-simple            │           │
│  │ Headers:                                     │           │
│  │  - x-wallet-address: 0xabc...               │           │
│  │  - x-auth-sig: <signature>                  │           │
│  │  - x-auth-ts: <timestamp>                   │           │
│  └──────────────────────────────────────────────┘           │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    Next.js Backend                           │
│  ┌──────────────────────────────────────┐                   │
│  │ 1. Verify signature                  │                   │
│  │ 2. Validate timestamp (5min window)  │                   │
│  │ 3. Forward to TEE backend            │                   │
│  └──────────────────────────────────────┘                   │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    TEE Backend / Stripe                      │
│  ┌──────────────────────────────────────┐                   │
│  │ 1. Get or create Stripe customer     │                   │
│  │ 2. Create checkout session           │                   │
│  │ 3. Return session ID + URL           │                   │
│  └──────────────────────────────────────┘                   │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                Mobile App Opens Browser                      │
│  ┌──────────────────────────────────────┐                   │
│  │ Stripe Checkout Page                 │                   │
│  │ User completes payment               │                   │
│  │ Redirects to success URL with deep   │                   │
│  │ link: yourapp://stripe-success       │                   │
│  └──────────────────────────────────────┘                   │
└─────────────────────────────────────────────────────────────┘
```

---

## Prerequisites

### Backend Requirements

- ✅ Next.js API routes (already implemented)
- ✅ Stripe account with API keys
- ✅ TEE backend endpoint configured
- ✅ Webhook endpoint configured

### Mobile App Requirements

- Wallet connection library (e.g., Thirdweb, WalletConnect, wagmi-react-native)
- Ability to sign messages with user's wallet
- Deep link configuration
- HTTP client (fetch, axios, etc.)
- In-app browser or system browser launcher

---

## Backend Setup

### 1. Environment Variables

Ensure these variables are set in your backend environment:

```bash
# Stripe Configuration
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...

# TEE Backend
NEXT_PUBLIC_TEE_ENCLAVE_URL=https://your-tee-backend.com
# OR
NEXT_PUBLIC_TEE_ENDPOINT=https://your-tee-backend.com

# Site URL (for redirects)
NEXT_PUBLIC_SITE_URL=https://your-app-domain.com
```

### 2. Backend API Route

The backend already has the mobile subscription endpoint implemented at:

**`app/(chat)/api/mobile/subscribe-simple/route.ts`**

This endpoint:
1. Validates the wallet signature
2. Ensures the timestamp is within 5 minutes
3. Forwards the request to your TEE backend
4. Returns the Stripe checkout session

### 3. Webhook Setup

Configure your Stripe webhook to point to your backend:

**Webhook URL**: `https://your-domain.com/api/stripe-webhook-simple`

**Events to Listen For**:
- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.payment_succeeded`
- `invoice.payment_failed`

---

## Mobile Implementation

### Complete Standalone React Native / Expo Code

Below is a complete, production-ready implementation that you can copy-paste into your Expo app. No dependencies on the original repo required.

#### Step 1: Install Dependencies

```bash
# Core Expo dependencies
npx expo install expo-web-browser expo-linking expo-secure-store

# Wallet integration - Thirdweb (recommended)
npm install @thirdweb-dev/react-native ethers@5

# UI components (optional but recommended)
npm install react-native-svg
npx expo install react-native-gesture-handler react-native-reanimated
```

#### Step 2: Environment Variables

Create `.env` file in your project root:

```bash
# Your backend API URL (TEE enclave)
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-app-domain.com

# Your app's deep link scheme
EXPO_PUBLIC_APP_SCHEME=yourapp

# Thirdweb Client ID (get from https://thirdweb.com/dashboard)
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_client_id

# Optional: Price IDs if you want to hardcode them
EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID=price_xxx
EXPO_PUBLIC_STRIPE_PRO_PRICE_ID=price_yyy
```

#### Step 3: Configure Deep Links

**`app.json` (Expo)**:
```json
{
  "expo": {
    "name": "Your App",
    "scheme": "yourapp",
    "ios": {
      "bundleIdentifier": "com.yourcompany.yourapp",
      "supportsTablet": true
    },
    "android": {
      "package": "com.yourcompany.yourapp",
      "adaptiveIcon": {
        "foregroundImage": "./assets/adaptive-icon.png",
        "backgroundColor": "#ffffff"
      }
    },
    "plugins": [
      [
        "expo-build-properties",
        {
          "android": {
            "minSdkVersion": 21
          }
        }
      ]
    ]
  }
}
```

**iOS `Info.plist`** (for bare React Native):
```xml
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLSchemes</key>
    <array>
      <string>yourapp</string>
    </array>
  </dict>
</array>
```

**Android `AndroidManifest.xml`**:
```xml
<intent-filter>
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />
  <data android:scheme="yourapp" />
</intent-filter>
```

#### Step 4: Create Complete Standalone Files

Below are all the files you need. Copy these into your Expo project.

---

### File 1: Wallet Context Provider

**`contexts/WalletContext.tsx`** - Complete wallet management with Thirdweb:

```typescript
import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react'
import { ThirdwebProvider, ConnectWallet, useAddress, useSDK } from '@thirdweb-dev/react-native'

const THIRDWEB_CLIENT_ID = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID || ''

interface WalletContextType {
  address: string | undefined
  isConnected: boolean
  signMessage: (message: string) => Promise<string>
  disconnect: () => Promise<void>
}

const WalletContext = createContext<WalletContextType | undefined>(undefined)

// Inner component that uses Thirdweb hooks
function WalletProviderInner({ children }: { children: ReactNode }) {
  const address = useAddress()
  const sdk = useSDK()
  const isConnected = !!address

  const signMessage = async (message: string): Promise<string> => {
    if (!address || !sdk) {
      throw new Error('Wallet not connected')
    }

    try {
      const signer = sdk.getSigner()
      if (!signer) {
        throw new Error('No signer available')
      }
      
      const signature = await signer.signMessage(message)
      return signature
    } catch (error: any) {
      console.error('Error signing message:', error)
      throw new Error(error.message || 'Failed to sign message')
    }
  }

  const disconnect = async () => {
    try {
      await sdk?.wallet.disconnect()
    } catch (error) {
      console.error('Error disconnecting:', error)
    }
  }

  const value: WalletContextType = {
    address,
    isConnected,
    signMessage,
    disconnect,
  }

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}

// Main provider with Thirdweb wrapper
export function WalletProvider({ children }: { children: ReactNode }) {
  return (
    <ThirdwebProvider
      clientId={THIRDWEB_CLIENT_ID}
      activeChain="ethereum"
    >
      <WalletProviderInner>{children}</WalletProviderInner>
    </ThirdwebProvider>
  )
}

// Hook to use wallet context
export function useWallet() {
  const context = useContext(WalletContext)
  if (!context) {
    throw new Error('useWallet must be used within WalletProvider')
  }
  return context
}

// Export ConnectWallet button for easy use
export { ConnectWallet }
```

---

### File 2: Stripe Service

**`services/stripeService.ts`** - Complete Stripe checkout implementation:

```typescript
import * as WebBrowser from 'expo-web-browser'

const API_BASE_URL = process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL || 'https://your-app-domain.com'
const DEEP_LINK_SCHEME = process.env.EXPO_PUBLIC_APP_SCHEME || 'yourapp'

export interface CreateCheckoutParams {
  walletAddress: string
  signMessage: (message: string) => Promise<string>
  priceId?: string
  tier?: 'basic' | 'pro'
}

export interface CheckoutResponse {
  sessionId: string
  url: string
}

export interface SubscriptionStatus {
  hasSubscription: boolean
  status?: 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete'
  periodEnd?: number
  tier?: 'basic' | 'pro'
  priceId?: string
}

/**
 * Signs an authentication message for API requests
 * Returns signature and timestamp for auth headers
 */
async function signAuthMessage(
  walletAddress: string,
  signMessageFn: (message: string) => Promise<string>
): Promise<{ signature: string; timestamp: number }> {
  const timestamp = Date.now()
  const message = `pryv-auth:${walletAddress.toLowerCase()}:${timestamp}`
  
  const signature = await signMessageFn(message)
  
  return { signature, timestamp }
}

/**
 * Creates a Stripe checkout session for the user
 * 
 * @param params.walletAddress - User's wallet address
 * @param params.signMessage - Function to sign messages with wallet
 * @param params.priceId - Optional Stripe price ID
 * @param params.tier - Optional tier ('basic' or 'pro')
 * @returns Session ID and checkout URL
 */
export async function createCheckoutSession(
  params: CreateCheckoutParams
): Promise<CheckoutResponse> {
  const { walletAddress, signMessage, priceId, tier } = params
  
  // Sign authentication message
  const { signature, timestamp } = await signAuthMessage(walletAddress, signMessage)
  
  // Prepare request body
  const body: any = {
    walletAddress: walletAddress.toLowerCase(),
  }
  
  if (priceId) {
    body.priceId = priceId
  }
  
  if (tier) {
    body.tier = tier
  }
  
  // Make API request
  const response = await fetch(
    `${API_BASE_URL}/api/mobile/subscribe-simple`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-wallet-address': walletAddress.toLowerCase(),
        'x-auth-sig': signature,
        'x-auth-ts': timestamp.toString(),
      },
      body: JSON.stringify(body),
    }
  )
  
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: 'Unknown error' }))
    throw new Error(errorData.error || `HTTP ${response.status}: Failed to create checkout session`)
  }
  
  const data = await response.json()
  
  if (!data.sessionId || !data.url) {
    throw new Error('Invalid response from server: missing sessionId or url')
  }
  
  return data
}

/**
 * Opens the Stripe checkout page in browser
 * Returns to app via deep link on completion
 * 
 * @param params - Same params as createCheckoutSession
 * @returns 'success', 'cancelled', or 'error'
 */
export async function openStripeCheckout(
  params: CreateCheckoutParams
): Promise<'success' | 'cancelled' | 'error'> {
  try {
    // Create checkout session
    const { url } = await createCheckoutSession(params)
    
    if (!url) {
      throw new Error('No checkout URL returned')
    }
    
    // Open in-app browser
    const result = await WebBrowser.openBrowserAsync(url, {
      // iOS options
      controlsColor: '#000000',
      dismissButtonStyle: 'close',
      readerMode: false,
      
      // Android options
      showTitle: true,
      enableBarCollapsing: false,
      
      // Common options
      toolbarColor: '#ffffff',
      enableDefaultShareMenuItem: false,
    })
    
    // Browser was closed
    if (result.type === 'cancel') {
      return 'cancelled'
    }
    
    // Browser was dismissed (user might have completed or cancelled)
    if (result.type === 'dismiss') {
      return 'success'
    }
    
    return 'success'
  } catch (error: any) {
    console.error('Error opening Stripe checkout:', error)
    return 'error'
  }
}

/**
 * Gets the current subscription status for a wallet
 * 
 * @param walletAddress - User's wallet address
 * @param signMessage - Function to sign messages with wallet
 * @returns Subscription status or null if none found
 */
export async function getSubscriptionStatus(
  walletAddress: string,
  signMessage: (message: string) => Promise<string>
): Promise<SubscriptionStatus | null> {
  try {
    const { signature, timestamp } = await signAuthMessage(walletAddress, signMessage)
    
    const response = await fetch(
      `${API_BASE_URL}/api/mobile/subscription-status?walletAddress=${walletAddress}`,
      {
        headers: {
          'x-wallet-address': walletAddress.toLowerCase(),
          'x-auth-sig': signature,
          'x-auth-ts': timestamp.toString(),
        },
      }
    )
    
    if (!response.ok) {
      console.warn('Subscription status check failed:', response.status)
      return null
    }
    
    const data = await response.json()
    return data
  } catch (error) {
    console.error('Error getting subscription status:', error)
    return null
  }
}

/**
 * Opens the Stripe Customer Portal for subscription management
 * User can update payment method, cancel subscription, etc.
 * 
 * @param walletAddress - User's wallet address
 * @param signMessage - Function to sign messages with wallet
 */
export async function openCustomerPortal(
  walletAddress: string,
  signMessage: (message: string) => Promise<string>
): Promise<void> {
  try {
    const { signature, timestamp } = await signAuthMessage(walletAddress, signMessage)
    
    const response = await fetch(
      `${API_BASE_URL}/api/mobile/create-portal-session`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-wallet-address': walletAddress.toLowerCase(),
          'x-auth-sig': signature,
          'x-auth-ts': timestamp.toString(),
        },
        body: JSON.stringify({
          returnUrl: `${DEEP_LINK_SCHEME}://settings`,
        }),
      }
    )
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Unknown error' }))
      throw new Error(errorData.error || 'Failed to create portal session')
    }
    
    const { url } = await response.json()
    
    if (!url) {
      throw new Error('No portal URL returned')
    }
    
    await WebBrowser.openBrowserAsync(url, {
      controlsColor: '#000000',
      dismissButtonStyle: 'close',
      toolbarColor: '#ffffff',
    })
  } catch (error: any) {
    console.error('Error opening customer portal:', error)
    throw error
  }
}
```

---

## Authentication Flow

### Message Signing Process

1. **Generate Message**:
   ```typescript
   const timestamp = Date.now()
   const walletAddress = '0xabc...' // user's wallet address
   const message = `pryv-auth:${walletAddress.toLowerCase()}:${timestamp}`
   ```

2. **Sign Message**:
   ```typescript
   // Using Thirdweb
   import { useWallet } from '@thirdweb-dev/react-native'
   
   const wallet = useWallet()
   const signature = await wallet.sign(message)
   ```

3. **Send to Backend**:
   ```typescript
   const headers = {
     'x-wallet-address': walletAddress.toLowerCase(),
     'x-auth-sig': signature,
     'x-auth-ts': timestamp.toString(),
   }
   ```

4. **Backend Verification**:
   The backend verifies:
   - Signature is valid for the message
   - Timestamp is within 5 minutes
   - Wallet address matches the signature

---

## Creating Checkout Sessions

### Backend Configuration

Your TEE backend should create checkout sessions with mobile-friendly URLs:

```typescript
// Example TEE backend code
import Stripe from 'stripe'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

async function createCheckoutSession(walletAddress: string, priceId: string) {
  // Get or create customer
  const customer = await getOrCreateCustomer(walletAddress)
  
  // Create checkout session
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customer.id,
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    // Mobile deep link URLs
    success_url: 'yourapp://stripe-success?session_id={CHECKOUT_SESSION_ID}',
    cancel_url: 'yourapp://stripe-cancel',
    
    // Alternative: Use a web redirect that then opens the deep link
    // success_url: 'https://your-domain.com/stripe-redirect?success=true&session_id={CHECKOUT_SESSION_ID}',
    // cancel_url: 'https://your-domain.com/stripe-redirect?cancelled=true',
    
    allow_promotion_codes: true,
    billing_address_collection: 'auto',
  })
  
  return {
    sessionId: session.id,
    url: session.url,
  }
}

async function getOrCreateCustomer(walletAddress: string) {
  // Search for existing customer
  const customers = await stripe.customers.search({
    query: `metadata['walletAddress']:'${walletAddress.toLowerCase()}'`,
    limit: 1,
  })
  
  if (customers.data.length > 0) {
    return customers.data[0]
  }
  
  // Create new customer
  return await stripe.customers.create({
    metadata: {
      walletAddress: walletAddress.toLowerCase(),
    },
  })
}
```

---

## Deep Link Handling

### Option 1: Direct Deep Links

Configure Stripe checkout to redirect directly to your app:

```typescript
success_url: 'yourapp://stripe-success?session_id={CHECKOUT_SESSION_ID}'
cancel_url: 'yourapp://stripe-cancel'
```

**Pros**: Simple, direct  
**Cons**: May not work on all platforms/browsers

### Option 2: Web Redirect → Deep Link

Create a web page that opens the deep link:

**Backend checkout session**:
```typescript
success_url: 'https://your-domain.com/stripe-redirect?success=true&session_id={CHECKOUT_SESSION_ID}'
cancel_url: 'https://your-domain.com/stripe-redirect?cancelled=true'
```

**Web redirect page** (`pages/stripe-redirect.tsx`):
```typescript
import { useEffect } from 'react'
import { useRouter } from 'next/router'

export default function StripeRedirect() {
  const router = useRouter()
  const { success, cancelled, session_id } = router.query
  
  useEffect(() => {
    // Try to open deep link
    if (success) {
      window.location.href = `yourapp://stripe-success?session_id=${session_id}`
    } else if (cancelled) {
      window.location.href = 'yourapp://stripe-cancel'
    }
    
    // Fallback: show message if deep link doesn't work
    setTimeout(() => {
      // Show "Return to app" message
    }, 1000)
  }, [success, cancelled, session_id])
  
  return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="text-center">
        <h1 className="text-2xl font-bold mb-4">
          {success ? 'Payment Successful!' : 'Payment Cancelled'}
        </h1>
        <p className="text-gray-600 mb-4">Returning to app...</p>
        <p className="text-sm text-gray-500">
          If you're not redirected, <a href="yourapp://" className="text-blue-500">tap here</a>
        </p>
      </div>
    </div>
  )
}
```

**Pros**: More reliable across platforms  
**Cons**: Requires extra web page

---

## Subscription Status

### Checking Status

```typescript
import { getSubscriptionStatus } from './services/stripeService'

async function checkUserSubscription(walletAddress: string) {
  const status = await getSubscriptionStatus(walletAddress)
  
  if (status?.hasSubscription) {
    console.log('Active subscription!')
    console.log('Tier:', status.tier)
    console.log('Expires:', new Date(status.periodEnd! * 1000))
  } else {
    console.log('No active subscription')
  }
}
```

---

## Webhook Configuration

### Why Webhooks?

Webhooks ensure your backend is notified of subscription changes even if the user doesn't return to your app.

### Events to Handle

```typescript
// app/(chat)/api/stripe-webhook-simple/route.ts

import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { getStripe } from '@/lib/stripe/config'

const stripe = getStripe()
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET!

export async function POST(req: Request) {
  const body = await req.text()
  const signature = req.headers.get('stripe-signature')!
  
  let event: Stripe.Event
  
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
  } catch (err: any) {
    console.error('Webhook signature verification failed:', err.message)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }
  
  // Handle the event
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      console.log('Checkout completed:', session.id)
      // Update your database or send notification to user
      break
    }
    
    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      const subscription = event.data.object as Stripe.Subscription
      console.log('Subscription updated:', subscription.id, subscription.status)
      // Update subscription status in your system
      break
    }
    
    case 'customer.subscription.deleted': {
      const subscription = event.data.object as Stripe.Subscription
      console.log('Subscription deleted:', subscription.id)
      // Mark subscription as cancelled
      break
    }
    
    case 'invoice.payment_succeeded': {
      const invoice = event.data.object as Stripe.Invoice
      console.log('Payment succeeded:', invoice.id)
      // Extend subscription period
      break
    }
    
    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice
      console.log('Payment failed:', invoice.id)
      // Notify user of payment failure
      break
    }
  }
  
  return NextResponse.json({ received: true })
}
```

### Testing Webhooks Locally

Use Stripe CLI to forward webhooks to your local development server:

```bash
# Install Stripe CLI
brew install stripe/stripe-cli/stripe

# Login to Stripe
stripe login

# Forward webhooks to local server
stripe listen --forward-to localhost:3000/api/stripe-webhook-simple

# Trigger test events
stripe trigger checkout.session.completed
stripe trigger customer.subscription.updated
```

---

## Testing

### Test Mode Setup

1. **Use Stripe Test Keys**:
   ```bash
   STRIPE_SECRET_KEY=sk_test_...
   NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
   ```

2. **Test Card Numbers**:
   - Success: `4242 4242 4242 4242`
   - Decline: `4000 0000 0000 0002`
   - 3D Secure: `4000 0025 0000 3155`
   - Any future date for expiry
   - Any 3 digits for CVC

### Mobile Testing Checklist

- [ ] Wallet connection works
- [ ] Message signing produces valid signature
- [ ] Checkout session creation succeeds
- [ ] Browser/in-app browser opens with Stripe page
- [ ] Payment completes successfully
- [ ] Deep link returns to app
- [ ] Subscription status updates
- [ ] Cancel flow works
- [ ] Error handling displays correctly
- [ ] Works on both iOS and Android
- [ ] Works with TestFlight/Play Store beta

---

## Troubleshooting

### Issue: Signature Verification Fails

**Symptoms**: Getting 401 errors with "Signature verification failed"

**Solutions**:
1. Ensure message format is exactly: `pryv-auth:${walletAddress.toLowerCase()}:${timestamp}`
2. Check that timestamp is in milliseconds (not seconds)
3. Verify wallet address is lowercase in both message and header
4. Ensure signing library is compatible (use same format as web3.js/ethers)

**Debug**:
```typescript
// Log the message being signed
const message = `pryv-auth:${walletAddress.toLowerCase()}:${timestamp}`
console.log('Message to sign:', message)
console.log('Signature:', signature)
console.log('Timestamp:', timestamp, new Date(timestamp))
```

### Issue: Deep Link Doesn't Work

**Symptoms**: Browser opens but app doesn't open after payment

**Solutions**:
1. Check deep link scheme is registered in app config
2. Test deep link manually: `xcrun simctl openurl booted yourapp://test`
3. Use web redirect page instead of direct deep links
4. Ensure success_url in Stripe has correct scheme

**iOS Specific**:
- Check Associated Domains are configured if using universal links
- Verify URL scheme in Info.plist

**Android Specific**:
- Check intent filter in AndroidManifest.xml
- Test with `adb shell am start -W -a android.intent.action.VIEW -d "yourapp://test"`

### Issue: Checkout Session Creation Fails

**Symptoms**: Error creating checkout session

**Solutions**:
1. Verify TEE backend URL is correct and accessible
2. Check Stripe API keys are valid (test mode vs live mode)
3. Ensure price ID exists in Stripe dashboard
4. Check backend logs for detailed error

**Debug**:
```typescript
try {
  const session = await createCheckoutSession(params)
} catch (error: any) {
  console.error('Full error:', error)
  console.error('Response:', error.response)
  console.error('Status:', error.status)
}
```

### Issue: Webhook Not Receiving Events

**Symptoms**: Subscriptions created but webhooks not triggered

**Solutions**:
1. Check webhook endpoint is accessible publicly
2. Verify webhook secret matches Stripe dashboard
3. Check webhook events are configured in Stripe
4. Look at Stripe Dashboard → Webhooks → Your endpoint → Events log

**Local Testing**:
```bash
# Use ngrok to expose local server
ngrok http 3000

# Use ngrok URL in Stripe webhook settings
https://abc123.ngrok.io/api/stripe-webhook-simple
```

### Issue: Subscription Status Not Updating

**Symptoms**: Payment succeeds but status still shows no subscription

**Solutions**:
1. Wait a few seconds for webhook to process
2. Force refresh subscription status
3. Check Stripe dashboard to verify subscription was created
4. Verify customer metadata has correct walletAddress

**Debug**:
```typescript
// Check Stripe directly
const customers = await stripe.customers.search({
  query: `metadata['walletAddress']:'${walletAddress.toLowerCase()}'`,
})
console.log('Customer:', customers.data[0])

const subscriptions = await stripe.subscriptions.list({
  customer: customers.data[0]?.id,
})
console.log('Subscriptions:', subscriptions.data)
```

---

## Summary

This guide provides everything you need to implement Stripe checkout in your mobile app:

1. ✅ **Authentication**: Wallet signature-based auth (no cookies)
2. ✅ **Backend**: Existing API routes ready to use
3. ✅ **Mobile**: Complete React Native/Expo examples
4. ✅ **Deep Links**: Handle return to app after payment
5. ✅ **Webhooks**: Keep subscriptions in sync
6. ✅ **Testing**: Complete testing guide and checklist

The implementation is secure, scalable, and works across all platforms. Users sign messages with their wallet to authenticate, create checkout sessions, complete payment in a browser, and return to your app automatically.

For questions or issues, refer to the [Troubleshooting](#troubleshooting) section or check backend documentation.

