jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreSystemDatabase: jest.fn() }))
jest.mock('@/lib/cache', () => ({ buildCacheKey: jest.fn(() => 'entitlements-v2'), buildCachePattern: jest.fn(), clearCachePattern: jest.fn(), getCache: jest.fn(async () => null), setCache: jest.fn(async () => {}) }))
import { getFirestoreSystemDatabase } from '@/lib/platform/firestoreApplication.server'
import { buildCacheKey } from '@/lib/cache'
import { checkTenantFeatureAccess, getTenantCompanyFeaturePayload } from '@/lib/companyFeatures.server'

const tenant = { companySlug: 'example', databaseName: 'talio_company_example' }
beforeEach(() => {
  jest.clearAllMocks()
  getFirestoreSystemDatabase.mockResolvedValue({ list: async () => ({ records: [{ slug: 'example', databaseName: tenant.databaseName, isActive: true, subscription: { plan: 'budget', maxUsers: 9999 }, features: { payroll: true, teamChat: false }, miraTokens: { perUserAllocation: 9999 } }] }) })
})
test('shared tenant payload uses the canonical plan, not saved overrides', async () => {
  const payload = await getTenantCompanyFeaturePayload(tenant)
  expect(payload.features).toMatchObject({ payroll: false, teamChat: true, projects: true, miraAI: false })
  expect(payload.limits.maxUsers).toBe(50)
  expect(payload.miraTokens.perUserAllocation).toBe(0)
  expect(buildCacheKey).toHaveBeenCalledWith(expect.objectContaining({ params: { slug: 'example', entitlementsVersion: 2 } }))
})
test('premium API access is denied while included core features are allowed', async () => {
  const auth = { success: true, tenant }
  expect(await checkTenantFeatureAccess(auth, { allOf: ['payroll'] })).toMatchObject({ success: false, status: 403 })
  expect(await checkTenantFeatureAccess(auth, { allOf: ['projects'] })).toMatchObject({ success: true, plan: 'budget' })
})
test('a company from another tenant cannot supply entitlements', async () => {
  expect(await getTenantCompanyFeaturePayload({ ...tenant, databaseName: 'talio_company_other' })).toBeNull()
})
