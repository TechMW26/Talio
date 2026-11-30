import { getFirestoreSystemDatabase } from '@/lib/platform/firestoreApplication.server'
import {
  buildCacheKey,
  buildCachePattern,
  clearCachePattern,
  getCache,
  setCache,
} from '@/lib/cache'
import { getCompanyEntitlements } from '@/lib/planEntitlements'
import { HRMS_MODULES, HRMS_PHASES } from '@/lib/hrms/moduleRegistry'

function buildSharedFeatureCacheKey({ companySlug, databaseName }) {
  return buildCacheKey({
    tenantId: databaseName,
    role: 'any',
    userId: 'shared',
    namespace: 'company-features',
    // Do not reuse pre-enforcement feature payloads from the shared cache.
    params: { slug: companySlug, entitlementsVersion: 2 },
  })
}

export async function getTenantCompanyFeaturePayload({ companySlug, databaseName }) {
  if (!companySlug || !databaseName) {
    return null
  }

  const cacheKey = buildSharedFeatureCacheKey({ companySlug, databaseName })
  const cached = await getCache(cacheKey)
  if (cached) {
    return cached
  }

  const database = await getFirestoreSystemDatabase({ queryFields: { tenantcompanies: ['slug'] } })
  const { records } = await database.list('tenantcompanies', {
    filters: [{ field: 'slug', operator: '==', value: companySlug }], limit: 2,
  })
  const company = records[0]

  if (records.length !== 1 || !company?.isActive || company.databaseName !== databaseName) {
    return null
  }

  const plan = company.subscription?.plan || 'custom'
  const entitlements = getCompanyEntitlements(company)
  const response = {
    success: true,
    features: entitlements.features,
    plan,
    miraTokens: { perUserAllocation: entitlements.miraTokensPerUser },
    limits: { maxUsers: entitlements.maxUsers, maxStorageGB: entitlements.maxStorageGB },
    updatedAt: company.updatedAt,
    companySlug: company.slug,
    databaseName: company.databaseName,
    modules: HRMS_MODULES,
    modulePhases: HRMS_PHASES,
  }

  // The database result is authoritative; a slow remote cache must not extend
  // the critical path of every authenticated API request.
  void setCache(cacheKey, response, 300).catch(() => {})
  return response
}

/**
 * Server-side feature gate. Routes must use this in addition to UI hiding.
 */
export async function checkTenantFeatureAccess(auth, { allOf = [], anyOf = [] } = {}) {
  if (!auth?.success || !auth?.tenant?.companySlug || !auth?.tenant?.databaseName) {
    return { success: false, status: 401, message: 'Tenant authentication is required' }
  }

  const payload = await getTenantCompanyFeaturePayload({
    companySlug: auth.tenant.companySlug,
    databaseName: auth.tenant.databaseName,
  })

  if (!payload) {
    return { success: false, status: 403, message: 'Tenant feature configuration was not found' }
  }

  const missing = allOf.filter((featureKey) => payload.features[featureKey] !== true)
  const anyAllowed = anyOf.length === 0 || anyOf.some((featureKey) => payload.features[featureKey] === true)
  if (missing.length || !anyAllowed) {
    return {
      success: false,
      status: 403,
      code: 'FEATURE_DISABLED',
      message: 'This module is disabled for your company',
      missing: missing.length ? missing : anyOf,
    }
  }

  return { success: true, features: payload.features, plan: payload.plan }
}

export async function clearTenantCompanyFeaturesCache({ companySlug, databaseName }) {
  if (!databaseName) {
    return
  }

  const pattern = buildCachePattern({
    tenantId: databaseName,
    role: '*',
    userId: '*',
    namespace: 'company-features',
  })

  await clearCachePattern(pattern)
}
