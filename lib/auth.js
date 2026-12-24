import { jwtVerify } from 'jose'
import { attendanceSessionClient } from './platform/mobileDevice'
import { getFirestoreTenantDatabase } from './platform/firestoreApplication.server'
import { getApiFeatureRule } from './planFeatures'
import { checkTenantFeatureAccess } from './companyFeatures.server'
import { getMiraAccess, isMiraExecutionPath } from './miraAccess.server'

// ============================================================================
// PERFORMANCE: Cached JWT secret + in-process token cache
// Eliminates repeated TextEncoder allocation and redundant jwtVerify calls
// ============================================================================
let _cachedJwtSecret = null
function getJwtSecret() {
  if (!_cachedJwtSecret) {
    if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required')
    _cachedJwtSecret = new TextEncoder().encode(process.env.JWT_SECRET)
  }
  return _cachedJwtSecret
}

// In-process token verification cache (mirrors middleware.js pattern)
// Prevents double-verification when middleware already verified the same token
const AUTH_TOKEN_CACHE = globalThis.__authTokenCache || new Map()
const AUTH_TOKEN_CACHE_TTL = 5 * 60 * 1000 // 5 minutes
const AUTH_TOKEN_CACHE_MAX = 500
if (!globalThis.__authTokenCache) {
  globalThis.__authTokenCache = AUTH_TOKEN_CACHE
}

function getCachedTokenPayload(token) {
  const entry = AUTH_TOKEN_CACHE.get(token)
  if (!entry) return null
  if (Date.now() >= entry.expiresAt) {
    AUTH_TOKEN_CACHE.delete(token)
    return null
  }
  return entry.payload
}

function setCachedTokenPayload(token, payload) {
  if (AUTH_TOKEN_CACHE.size >= AUTH_TOKEN_CACHE_MAX) {
    const firstKey = AUTH_TOKEN_CACHE.keys().next().value
    AUTH_TOKEN_CACHE.delete(firstKey)
  }
  AUTH_TOKEN_CACHE.set(token, {
    payload,
    expiresAt: Math.min(Date.now() + AUTH_TOKEN_CACHE_TTL, payload.exp ? payload.exp * 1000 : Infinity)
  })
}

/**
 * Verify JWT token from string
 * Uses in-process cache to avoid redundant cryptographic verification
 * @param {string} token - JWT token string
 * @returns {Object|null} - Decoded payload or null
 */
export async function verifyToken(token) {
  try {
    if (!token) {
      return null
    }

    // Check in-process cache first (avoids redundant jwtVerify)
    const cached = getCachedTokenPayload(token)
    if (cached) return cached

    const { payload } = await jwtVerify(token, getJwtSecret(), { algorithms: ['HS256'] })

    // Voice gateway credentials are not application login credentials.
    if (payload.purpose === 'mira-voice-bridge' || payload.aud === 'mira-voice-bridge') return null
    // Cache the verified payload
    setCachedTokenPayload(token, payload)

    return payload
  } catch (error) {
    if (error?.code === 'ERR_JWT_EXPIRED') {
      console.warn('[AUTH] Expired token rejected')
    } else {
      console.error('Token verification error:', error)
    }
    return null
  }
}

/**
 * Verify token from request object and return user data with tenant info
 * SECURITY: This function REQUIRES tenant context - no fallback to default DB
 * 
 * @param {Request} request - Next.js request object
 * @returns {Object} - { success: boolean, user?: Object, tenant?: Object, message?: string }
 */
export async function verifyTokenFromRequest(request) {
  try {
    // Extract token from Authorization header or cookies
    const authHeader = request.headers.get('authorization')
    const token = authHeader?.replace('Bearer ', '') || request.cookies?.get('token')?.value

    if (!token) {
      return {
        success: false,
        message: 'No authentication token provided'
      }
    }

    // Never trust client-supplied identity headers. Cryptographic verification is
    // cached above, so repeated route checks do not add repeated JWT work.
    const payload = await verifyToken(token)

    if (!payload) {
      return {
        success: false,
        message: 'Invalid or expired token'
      }
    }

    // Standalone Mira links can invoke the allowlisted Talio action gateway,
    // never Talio chat, voice generation, balance or billing endpoints.
    if (payload.delegation === 'mira-cloud-actions' && (!request.url || new URL(request.url).pathname !== '/api/ai/mira-actions')) {
      return { success: false, status: 403, message: 'This linked credential only authorizes Talio workplace actions.' }
    }
    // SECURITY: Require tenant context - no fallback to default database
    if (!payload.databaseName) {
      console.error('[AUTH SECURITY] Token missing databaseName - rejecting request for:', payload.email);
      return {
        success: false,
        message: 'Invalid session - please log in again'
      }
    }

    // Extract tenant info from JWT
    const tenantInfo = {
      databaseName: payload.databaseName,
      companySlug: payload.companySlug,
      companyName: payload.companyName,
    };

    // Tenant archive/revocation must propagate between workers immediately.
    // Structural repository lookups may cache the catalog, authorization may not.
    const database = await getFirestoreTenantDatabase(tenantInfo.databaseName, { freshAuthorization: true, queryFields: { usersessions: ['tokenId'] } })
    let session
    if (payload.tokenId) {
      const { records: sessions } = await database.list('usersessions', { filters: [{ field: 'tokenId', operator: '==', value: payload.tokenId }], limit: 2 })
      session = sessions[0]
      const sessionExpiry = session?.expiresAt ? new Date(session.expiresAt).getTime() : NaN
      if (sessions.length !== 1 || !session?.isActive || String(session.user) !== String(payload.userId) || !Number.isFinite(sessionExpiry) || sessionExpiry <= Date.now()) {
        return { success: false, message: 'Session is expired or revoked; please log in again' }
      }
    }

    // Authorization reads are fresh: a cached profile cannot bypass a password
    // reset, disabled account or role change for another five minutes.
    const user = await database.get('users', String(payload.userId))

    if (!user) {
      return {
        success: false,
        message: 'User not found'
      }
    }

    if (!user.isActive) {
      return {
        success: false,
        message: 'User account is deactivated'
      }
    }

    if ((Number(user.authVersion) || 0) !== (Number(payload.authVersion) || 0)) {
      return { success: false, message: 'Credentials changed; please log in again' }
    }

    // No profile cache write here: authorization deliberately reads MongoDB
    // fresh, and no consumer uses this old cache entry. Writing it on every
    // API request only adds Redis traffic and retains private data needlessly.

    const result = {
      success: true,
      user: {
        ...payload,
        sessionClient: payload.sessionClient ?? attendanceSessionClient(session?.userAgent),
        sessionRecordId: session?._id,
        token, // include raw token for downstream API calls
        _id: user._id,
        id: user._id,
        email: user.email,
        role: user.role,
        roleId: user.roleId ? user.roleId.toString() : null,
        employeeId: user.employeeId,
        // Reuse this freshly authorized value on voice turns, never a JWT preference.
        miraLanguage: user.miraPreferences?.lastLanguage,
        isDepartmentHead: user.isDepartmentHead === true,
        headOfDepartments: Array.isArray(user.headOfDepartments) ? user.headOfDepartments : [],
        isDepartmentManager: user.isDepartmentManager === true,
        departmentManagerOf: Array.isArray(user.departmentManagerOf) ? user.departmentManagerOf : [],
        teamLeaderOf: Array.isArray(user.teamLeaderOf) ? user.teamLeaderOf : [],
        teamMemberOf: Array.isArray(user.teamMemberOf) ? user.teamMemberOf : [],
        // Permissions must be resolved against the current role, never JWT claims.
        permissions: undefined,
      },
      // Include tenant info for API routes to use
      tenant: tenantInfo,
    }
    // Legacy routes using token verification directly must not bypass the
    // company plan gates applied by getAuthAndDatabase.
    const moduleRule = request.url ? getApiFeatureRule(new URL(request.url).pathname) : null
    if (moduleRule) {
      const feature = await checkTenantFeatureAccess(result, moduleRule)
      if (!feature.success) return { ...feature, success: false, status: feature.status || 403 }
      result.companyFeatures = feature.features
    }
    // All Mira entry points, including legacy image/reminder routes that call
    // verifyTokenFromRequest directly, share this fresh authorization check.
    if (request.url && isMiraExecutionPath(new URL(request.url).pathname)) {
      // Independent read-only gates can run together. Both must still pass on
      // every turn; do not cache revocations or start generation speculatively.
      const [feature, access] = await Promise.all([
        checkTenantFeatureAccess(result, { allOf: ['miraAI'] }),
        getMiraAccess(database, result.user),
      ])
      if (!feature.success) return { ...feature, success: false, status: feature.status || 403 }
      if (!access.allowed) return { success: false, status: 403, code: 'MIRA_ACCESS_DISABLED', message: 'Mira is not enabled for your designation level' }
    }
    return result
  } catch (error) {
    console.error('Request token verification error:', error)
    return {
      success: false,
      message: 'Authentication failed'
    }
  }
}

/**
 * Get tenant database name from request (JWT payload)
 * This is useful for API routes that need to connect to the right database
 * @param {Request} request - Next.js request object
 * @returns {Promise<string|null>} - Database name or null
 */
export async function getTenantDatabaseFromRequest(request) {
  const auth = await verifyTokenFromRequest(request)
  return auth.success ? auth.tenant.databaseName : null
}

/**
 * Get tenant-aware authentication for API routes
 * SECURITY: This is the PRIMARY function API routes should use for multi-tenant database access
 * This function REQUIRES tenant context - it will reject requests without valid tenant info
 * 
 * @param {Request} request - Next.js request object
 * @returns {Promise<{success: boolean, user?: Object, tenant?: Object, message?: string}>}
 * 
 * @example
 * const { success, user, database, message } = await getAuthAndDatabase(request);
 * if (!success) return NextResponse.json({ message }, { status: 401 });
 * const employees = await database.list('employees', { limit: 100 });
 */
async function getFeatureScopedAuth(request) {
  // First verify the token and get user/tenant info
  const auth = await verifyTokenFromRequest(request);

  if (!auth.success) {
    return auth;
  }

  // SECURITY: Double-check tenant context exists
  if (!auth.tenant?.databaseName) {
    console.error('[AUTH SECURITY] Authentication returned no tenant context');
    return {
      success: false,
      message: 'Invalid session - please log in again'
    };
  }

  const apiFeatureRule = getApiFeatureRule(new URL(request.url).pathname)
  if (apiFeatureRule && !auth.companyFeatures) {
    const access = await checkTenantFeatureAccess(auth, apiFeatureRule)
    if (!access.success) {
      return {
        success: false,
        status: access.status || 403,
        code: access.code || 'FEATURE_DISABLED',
        message: access.message,
        missingFeatures: access.missing || [],
      }
    }

    auth.companyFeatures = access.features
  }

  return auth
}


/**
 * Middleware helper to check if user has required role
 * @param {Object} user - User object from verifyTokenFromRequest
 * @param {string[]} allowedRoles - Array of allowed roles
 * @returns {boolean}
 */
export async function getAuthAndDatabase(request, options = {}) {
  // Reuse the exact authentication and feature-gate policy without loading models.
  const auth = await getFeatureScopedAuth(request)
  if (!auth.success) return auth
  const database = await getFirestoreTenantDatabase(auth.tenant.databaseName, options)
  return { ...auth, database }
}

export function hasRole(user, allowedRoles) {
  if (!user || !user.role) {
    return false
  }
  return allowedRoles.includes(user.role)
}

/**
 * Synchronous permission check.
 * Reads from user.permissions (the resolved cache attached by requirePermission)
 * or user.permissionsCache (raw DB field).
 *
 * Use this inside a handler when you already have the user object and need to
 * branch on a secondary permission without a second DB round-trip.
 *
 * @param {Object} user - User object with permissions or permissionsCache
 * @param {string} pageSlug - A key from PAGE_SLUGS
 * @param {string} action - A key from ACTIONS
 * @returns {boolean}
 */
export function hasPermission(user, pageSlug, action) {
  const perms = user?.permissions || user?.permissionsCache
  if (!perms) return false
  const key = `${action}_${pageSlug}`
  return perms[pageSlug]?.[key] === true
}
