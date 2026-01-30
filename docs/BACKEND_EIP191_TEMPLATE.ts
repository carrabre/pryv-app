/**
 * Backend EIP-191 Implementation Template
 * 
 * This is a ready-to-use implementation for verifying EIP-191 signatures
 * from the mobile app.
 * 
 * Requirements:
 * - Node.js 18+
 * - viem: npm install viem
 * - express: npm install express
 */

import express, { Request, Response } from 'express'
import { verifyMessage } from 'viem'
import type { Address, Hex } from 'viem'
import crypto from 'crypto'

const app = express()
const PORT = process.env.PORT || 5002

// CORS middleware (adjust origins as needed)
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*')
  res.header('Access-Control-Allow-Headers', 'Content-Type')
  next()
})

// In-memory cache for used UUIDs (use Redis in production)
const usedUUIDs = new Set<string>()

// UUID regex for validation
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * User Hash Endpoint
 * 
 * Verifies EIP-191 wallet signature and returns a deterministic user hash
 * 
 * GET /user-hash?walletAddress={address}&message={message}&signature={sig}
 */
app.get('/user-hash', async (req: Request, res: Response) => {
  const startTime = Date.now()
  
  try {
    // 1. Extract query parameters
    const { walletAddress, message, signature } = req.query
    
    console.log('📥 [AUTH] Signature verification request:', {
      walletAddress,
      messagePreview: typeof message === 'string' ? message.substring(0, 50) + '...' : undefined,
      signaturePreview: typeof signature === 'string' ? signature.substring(0, 20) + '...' : undefined,
      timestamp: new Date().toISOString()
    })
    
    // 2. Validate required parameters
    if (!walletAddress || !message || !signature) {
      console.warn('⚠️  [AUTH] Missing required parameters')
      return res.status(400).json({
        error: 'Missing required parameters',
        required: ['walletAddress', 'message', 'signature'],
        received: {
          walletAddress: !!walletAddress,
          message: !!message,
          signature: !!signature
        }
      })
    }
    
    // 3. Validate parameter types
    if (typeof walletAddress !== 'string' || typeof message !== 'string' || typeof signature !== 'string') {
      console.warn('⚠️  [AUTH] Invalid parameter types')
      return res.status(400).json({
        error: 'Invalid parameter types',
        expected: 'All parameters must be strings'
      })
    }
    
    // 4. Validate wallet address format
    const addressRegex = /^0x[a-fA-F0-9]{40}$/
    if (!addressRegex.test(walletAddress)) {
      console.warn('⚠️  [AUTH] Invalid wallet address format:', walletAddress)
      return res.status(400).json({
        error: 'Invalid wallet address format',
        expected: '0x followed by 40 hexadecimal characters'
      })
    }
    
    // 5. Validate signature format
    const signatureRegex = /^0x[a-fA-F0-9]{130}$/
    if (!signatureRegex.test(signature)) {
      console.warn('⚠️  [AUTH] Invalid signature format')
      return res.status(400).json({
        error: 'Invalid signature format',
        expected: '0x followed by 130 hexadecimal characters (65 bytes)',
        received: `${signature.length} characters`
      })
    }
    
    // 6. Validate message format
    const messageRegex = /^Retrieve My User Hash\. UUID: [0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    if (!messageRegex.test(message)) {
      console.warn('⚠️  [AUTH] Invalid message format:', message)
      return res.status(400).json({
        error: 'Invalid message format',
        expected: 'Retrieve My User Hash. UUID: {valid-uuid-v4}',
        received: message
      })
    }
    
    // 7. Extract and validate UUID
    const uuid = message.split('UUID: ')[1]
    if (!UUID_REGEX.test(uuid)) {
      console.warn('⚠️  [AUTH] Invalid UUID format:', uuid)
      return res.status(400).json({
        error: 'Invalid UUID format',
        expected: 'Valid UUID v4'
      })
    }
    
    // 8. Check for UUID replay (prevent reuse)
    if (usedUUIDs.has(uuid)) {
      console.warn('⚠️  [AUTH] UUID already used (possible replay attack):', uuid)
      return res.status(401).json({
        error: 'UUID already used',
        message: 'This authentication request has already been processed'
      })
    }
    
    // 9. Verify EIP-191 signature using viem
    console.log('🔐 [AUTH] Verifying EIP-191 signature...')
    
    let isValid: boolean
    try {
      isValid = await verifyMessage({
        address: walletAddress as Address,
        message: message,              // Original message (viem adds EIP-191 prefix internally)
        signature: signature as Hex
      })
    } catch (verifyError) {
      console.error('❌ [AUTH] Signature verification error:', verifyError)
      return res.status(500).json({
        error: 'Signature verification failed',
        message: 'An error occurred while verifying the signature'
      })
    }
    
    // 10. Check verification result
    if (!isValid) {
      console.warn('⚠️  [AUTH] Invalid signature for wallet:', walletAddress)
      console.warn('⚠️  [AUTH] Message:', message)
      console.warn('⚠️  [AUTH] This could indicate:')
      console.warn('    - Wrong private key used')
      console.warn('    - Message was modified')
      console.warn('    - Signature was tampered with')
      
      return res.status(401).json({
        error: 'Invalid signature',
        message: 'The signature does not match the wallet address and message'
      })
    }
    
    console.log('✅ [AUTH] Signature verified successfully')
    
    // 11. Mark UUID as used
    usedUUIDs.add(uuid)
    
    // 12. Generate deterministic user hash from wallet address
    // This creates a consistent hash for the same wallet address
    const userHash = crypto
      .createHash('sha256')
      .update(walletAddress.toLowerCase())  // Normalize to lowercase
      .digest('hex')
    
    const duration = Date.now() - startTime
    
    console.log('✅ [AUTH] User authenticated successfully:', {
      walletAddress,
      userHash,
      duration: `${duration}ms`,
      timestamp: new Date().toISOString()
    })
    
    // 13. Return success response
    return res.status(200).json({
      userHash,
      verified: true,
      timestamp: Date.now()
    })
    
  } catch (error: any) {
    const duration = Date.now() - startTime
    
    console.error('❌ [AUTH] Unexpected error:', {
      error: error.message,
      stack: error.stack,
      duration: `${duration}ms`
    })
    
    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred during authentication'
    })
  }
})

/**
 * User Data Endpoint
 * 
 * Returns user data for a given user hash
 * 
 * GET /user?userHash={userHash}&walletAddress={address}&message={message}&signature={signature}
 */
app.get('/user', async (req: Request, res: Response) => {
  try {
    const { userHash, walletAddress, message, signature } = req.query
    
    if (!userHash || typeof userHash !== 'string') {
      return res.status(400).json({
        error: 'Missing or invalid userHash parameter'
      })
    }

    if (
      !walletAddress ||
      typeof walletAddress !== 'string' ||
      !message ||
      typeof message !== 'string' ||
      !signature ||
      typeof signature !== 'string'
    ) {
      return res.status(401).json({
        error: 'Missing wallet auth fields'
      })
    }
    
    // TODO: Verify EIP-191/EIP-6492 signature for the message
    console.log('👤 [USER] Fetching user data for:', userHash)
    
    // TODO: Fetch user from database
    // For now, return mock data
    const mockUser = {
      id: userHash,
      walletAddress: 'Unknown',  // Should fetch from database
      tier: 'free' as const,
      usdLeftInPeriod: 100,
      createdAt: Date.now()
    }
    
    return res.status(200).json({
      user: mockUser
    })
    
  } catch (error: any) {
    console.error('❌ [USER] Error fetching user:', error)
    return res.status(500).json({
      error: 'Failed to fetch user data'
    })
  }
})

/**
 * Health Check Endpoint
 */
app.get('/health', (req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: Date.now(),
    uptime: process.uptime()
  })
})

/**
 * Clean up old UUIDs every hour
 * In production, use Redis with TTL instead
 */
setInterval(() => {
  const size = usedUUIDs.size
  usedUUIDs.clear()
  console.log(`🧹 [CLEANUP] Cleared ${size} used UUIDs from cache`)
}, 60 * 60 * 1000)

/**
 * Start server
 */
app.listen(PORT, () => {
  console.log('🚀 TEE Enclave API Server Started')
  console.log(`📡 Listening on http://localhost:${PORT}`)
  console.log('')
  console.log('Available endpoints:')
  console.log(`  GET  /user-hash - Verify EIP-191 signature`)
  console.log(`  GET  /user      - Fetch user data`)
  console.log(`  GET  /health    - Health check`)
  console.log('')
  console.log('🔐 EIP-191 signature verification enabled')
  console.log('✅ Ready to accept authentication requests')
})

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('👋 [SHUTDOWN] Received SIGTERM, shutting down gracefully')
  process.exit(0)
})

process.on('SIGINT', () => {
  console.log('👋 [SHUTDOWN] Received SIGINT, shutting down gracefully')
  process.exit(0)
})

/**
 * Example Usage:
 * 
 * 1. Start the server:
 *    npm install express viem
 *    npx tsx server.ts
 * 
 * 2. Test with curl:
 *    curl "http://localhost:5002/user-hash?walletAddress=0x...&message=Retrieve+My+User+Hash.+UUID:+abc-123&signature=0x..."
 * 
 * 3. Expected response (200 OK):
 *    {"userHash":"b3364e1c...","verified":true,"timestamp":1234567890}
 * 
 * 4. Expected errors:
 *    - 400: Missing/invalid parameters
 *    - 401: Invalid signature or UUID reuse
 *    - 500: Server error
 */

