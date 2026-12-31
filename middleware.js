import { NextResponse } from 'next/server'
import { jwtVerify } from 'jose'
import { isMigrationFrozen, isMigrationProducerPaused, isMigrationDrainCallback } from './lib/platform/migrationFence.cjs'
import { mailConnectLoginUrl } from './lib/mailConnectAccess'
import { ORGANOGRAM_ENABLED, ORGANOGRAM_PATH } from './lib/organogramAccess'

// Signing in from the Gmail connect page must come back to it, not to the dashboard
// (employees are blocked from the web dashboard and would see the download screen).
const loginRedirectUrl = request => new URL(mailConnectLoginUrl(request.nextUrl) || '/login', request.url)

const TOKEN_CACHE = global.__tokenCache || new Map()
const TOKEN_CACHE_TTL = 5 * 60 * 1000
const TOKEN_CACHE_MAX_SIZE = 500 // Prevent unbounded memory growth
const VERIFIED_HEADER_NAMES = [
  'x-user-id',
  'x-verified-user-id',
  'x-verified-database',
  'x-verified-email',
  'x-verified-company-slug',
  'x-verified-company-name',
  'x-verified-role',
]

if (!global.__tokenCache) {
  global.__tokenCache = TOKEN_CACHE
}

// Cache the encoded JWT secret globally - avoids re-encoding on every request
let _cachedJwtSecret = null
function getJwtSecret() {
  if (!_cachedJwtSecret) {
    _cachedJwtSecret = new TextEncoder().encode(process.env.JWT_SECRET)
  }
  return _cachedJwtSecret
}

function getCachedPayload(token) {
  const cached = TOKEN_CACHE.get(token)
  if (!cached) return null
  if (Date.now() > cached.expiresAt) {
    TOKEN_CACHE.delete(token)
    return null
  }
  return cached.payload
}

function setCachedPayload(token, payload) {
  // Evict oldest entries if cache is too large
  if (TOKEN_CACHE.size >= TOKEN_CACHE_MAX_SIZE) {
    const firstKey = TOKEN_CACHE.keys().next().value
    TOKEN_CACHE.delete(firstKey)
  }
  TOKEN_CACHE.set(token, {
    payload,
    expiresAt: Date.now() + TOKEN_CACHE_TTL
  })
}

export async function middleware(request) {
  // Some GET handlers persist sessions, variants or leases. Freeze the entire
  // API plane, including cron, queues and public webhooks, not just POST requests.
  if (isMigrationFrozen() && request.nextUrl.pathname.startsWith('/api/')
    && !(request.nextUrl.pathname === '/api/health' && request.method === 'GET')) {
    return NextResponse.json(
      { success: false, code: 'MIGRATION_WRITE_FENCE', message: 'Talio is migrating its database. Please retry shortly.' },
      { status: 503, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store', 'X-Talio-Migration-Freeze': '1' } },
    )
  }

  // Stop new HTTP producers without halting existing deployment-pinned queue
  // work. Production callbacks are private queue/v2beta triggers in vercel.json,
  // not publicly authenticated SDK endpoints. Never grant this exception to
  // ordinary local HTTP handlers or via a client-controlled bypass header.
  // This is not a source write fence: internal consumer writes/fan-out continue.
  if (isMigrationProducerPaused() && request.nextUrl.pathname.startsWith('/api/')) {
    if (process.env.VERCEL === '1' && isMigrationDrainCallback(request.nextUrl.pathname, request.method)) {
      return NextResponse.next()
    }
    if (!(request.nextUrl.pathname === '/api/health' && request.method === 'GET')) {
      return NextResponse.json(
        { success: false, code: 'MIGRATION_PRODUCER_PAUSE', message: 'Talio is undergoing database maintenance. Please retry shortly.' },
        { status: 503, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store', 'X-Talio-Migration-Producer-Pause': '1' } },
      )
    }
  }

  // Permanent redirect: app.talio.in/resources -> talio.in/resources
  if (request.nextUrl.pathname.startsWith('/resources')) {
    const redirectUrl = new URL(request.nextUrl.pathname + request.nextUrl.search, 'https://talio.in')
    return NextResponse.redirect(redirectUrl, { status: 301 })
  }

  // SuperAdmin routes - handle separately (uses superadmin_token on client side)
  // SuperAdmin auth is handled by the API routes themselves using superadminAuth.js
  if (request.nextUrl.pathname.startsWith('/superadmin')) {
    // Allow superadmin pages - they handle their own auth via localStorage
    return NextResponse.next()
  }

  // SuperAdmin API routes - use their own auth mechanism
  if (request.nextUrl.pathname.startsWith('/api/superadmin')) {
    return NextResponse.next()
  }

  const token = request.headers.get('authorization')?.split(' ')[1] ||
    request.cookies.get('token')?.value

  // Public routes that don't require authentication
  const publicRoutes = ['/', '/login', '/register', '/forgot-password', '/auth/forgot-password', '/auth/reset-password', '/setup', '/join', '/download']
  const publicApiRoutes = [
    '/api/mira/link/device', // Short-lived, rate-limited pairing; never accepts a login credential.
    '/api/mira/link/gateway', // Dedicated revocable grant, verified and scoped in the route.
    '/api/ai/mira-agent/llm', // Dedicated short-lived voice credential is verified in this route.
    '/api/ai/mira-agent/llm/chat/completions', // OpenAI-compatible provider URL suffix; same scoped credential check.
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/session',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/google/callback',
    '/api/recruitment/linkedin/callback',
    '/api/recruitment/webhooks/linkedin',
    '/api/integrations/wordpress/', // Dedicated per-tenant revocable recruitment token, validated in the route.
    '/api/assetlinks',
    '/api/meetings/guest/', // Guest meeting access (public)
    '/api/attendance-machines/ingest/', // Machine webhooks authenticate with a per-device token
    '/api/setup/check',
    '/api/setup/create-admin',
    '/api/setup/tenant', // Tenant setup with setup code
    '/api/images/', // GridFS image serving (loaded by img tags)
    '/api/latest-release', // Public metadata for latest downloadable release
    '/api/cron/', // Cron routes use CRON_SECRET for auth
    '/api/notifications/config', // Firebase config for service worker (public=true)
    '/api/health', // Health check endpoint (load balancers, monitoring)
    '/api/redis-status', // Redis connectivity status (operational)
    '/api/desktop/min-version', // Desktop app minimum version check (unauthenticated)
  ]

  // Routes allowed during forced password change
  const passwordChangeRoutes = ['/auth/change-password']
  const passwordChangeApiRoutes = [
    '/api/auth/change-password',
    '/api/auth/validate'
  ]

  // Socket.IO handles its own authentication via the handshake `auth` option.
  // Exclude it from middleware token checks so polling/upgrade requests are not blocked.
  if (request.nextUrl.pathname.startsWith('/api/socketio')) {
    return NextResponse.next()
  }

  const isPublicRoute = publicRoutes.some(route =>
    route === '/' ? request.nextUrl.pathname === '/' : request.nextUrl.pathname.startsWith(route)
  )
  const isPublicApiRoute = publicApiRoutes.some(route => route.startsWith('/api/ai/mira-agent/llm')
    ? request.nextUrl.pathname === route : request.nextUrl.pathname.startsWith(route))
  const isPasswordChangeRoute = passwordChangeRoutes.some(route => request.nextUrl.pathname.startsWith(route))
  const isPasswordChangeApiRoute = passwordChangeApiRoutes.some(route => request.nextUrl.pathname.startsWith(route))

  // Dedicated kiosk credential only. Never add GET, POST or subpaths here.
  const kiosk = request.nextUrl.pathname === '/api/attendance' && request.method === 'PUT'
  // No app token or other method: this route checks a worker-only capability.
  const worker = request.nextUrl.pathname === '/api/attendance/watchdog/pulse' && request.method === 'POST'
  if (isPublicRoute || isPublicApiRoute || kiosk || worker) {
    return NextResponse.next()
  }

  // Allow password change routes without additional checks
  if (isPasswordChangeRoute || isPasswordChangeApiRoute) {
    // Still need to verify token exists for password change routes
    if (!token && isPasswordChangeRoute) {
      return NextResponse.redirect(new URL('/login', request.url))
    }
    return NextResponse.next()
  }

  // Check if accessing API routes
  if (request.nextUrl.pathname.startsWith('/api/')) {
    if (!token) {
      return NextResponse.json(
        { message: 'Unauthorized' },
        { status: 401 }
      )
    }

    try {
      const cachedPayload = getCachedPayload(token)
      const payload = cachedPayload || (await jwtVerify(token, getJwtSecret())).payload
      if (payload.purpose === 'mira-voice-bridge' || payload.aud === 'mira-voice-bridge') return NextResponse.json({ message: 'Invalid application credential' }, { status: 401 })
      if (!cachedPayload) {
        setCachedPayload(token, payload)
      }

      // Forward only server-verified identity data to route handlers. These must
      // be request headers (not response headers), and any client-supplied values
      // must be removed first to prevent cross-tenant header spoofing.
      const requestHeaders = new Headers(request.headers)
      VERIFIED_HEADER_NAMES.forEach((name) => requestHeaders.delete(name))

      if (payload.userId) {
        requestHeaders.set('x-user-id', String(payload.userId))
        requestHeaders.set('x-verified-user-id', String(payload.userId))
      }
      if (payload.databaseName) requestHeaders.set('x-verified-database', String(payload.databaseName))
      if (payload.email) requestHeaders.set('x-verified-email', String(payload.email))
      if (payload.companySlug) requestHeaders.set('x-verified-company-slug', String(payload.companySlug))
      if (payload.companyName) requestHeaders.set('x-verified-company-name', String(payload.companyName))
      if (payload.role) requestHeaders.set('x-verified-role', String(payload.role))

      return NextResponse.next({
        request: {
          headers: requestHeaders,
        },
      })
    } catch (error) {
      return NextResponse.json(
        { message: 'Invalid token' },
        { status: 401 }
      )
    }
  }

  // For page routes, redirect to login if no token
  // BUT: Allow /dashboard through without token check - dashboard handles its own auth
  // This prevents redirect loops when cookies aren't working properly (e.g., VS Code Simple Browser)
  if (!token && request.nextUrl.pathname.startsWith('/dashboard')) {
    // Check for special bypass param (set by login page when redirecting)
    const bypassAuth = request.nextUrl.searchParams.get('_auth') === 'local'
    if (!bypassAuth) return NextResponse.redirect(loginRedirectUrl(request))
  }

  // For authenticated page routes (like dashboard), verify token
  if (token && request.nextUrl.pathname.startsWith('/dashboard')) {
    try {
      const cachedPayload = getCachedPayload(token)
      if (!cachedPayload) {
        const { payload } = await jwtVerify(token, getJwtSecret())
        setCachedPayload(token, payload)
      }
      // Token is valid - the frontend will handle forcePasswordChange redirect
      // since middleware can't access the database
    } catch (error) {
      // Invalid token, redirect to login
      const response = NextResponse.redirect(loginRedirectUrl(request))
      // Clear the invalid token cookie
      response.cookies.delete('token')
      return response
    }
  }

  // Resolve legacy bookmarks before the App Router streams the dashboard.
  // Only the local-storage session marker needs to survive the redirect.
  if (request.method === 'GET' || request.method === 'HEAD') {
    const { pathname } = request.nextUrl
    let destination
    if (pathname === '/dashboard/hrms') destination = '/dashboard/employees'
    if (!ORGANOGRAM_ENABLED && pathname === ORGANOGRAM_PATH) destination = '/dashboard'
    if (destination) {
      const url = new URL(destination, request.url)
      if (!token && request.nextUrl.searchParams.get('_auth') === 'local') {
        url.searchParams.set('_auth', 'local')
      }
      return NextResponse.redirect(url, { status: 307, headers: { 'Cache-Control': 'private, no-store' } })
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/dashboard/:path*', '/api/:path*', '/auth/:path*', '/resources/:path*', '/superadmin/:path*', '/setup/:path*'],
}

