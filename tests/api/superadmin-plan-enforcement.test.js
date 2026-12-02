jest.mock('@/lib/superadminAuth', () => ({ verifySuperAdmin: jest.fn() }))
jest.mock('@/lib/platform/firestoreSuperadmin.server', () => ({
  ...jest.requireActual('@/lib/platform/firestoreSuperadmin.server'),
  getSuperadminStore: jest.fn(), mutateCompany: jest.fn(),
}))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn(), setFirestoreTenantActive: jest.fn(), getFirestoreSystemDatabase: jest.fn() }))
jest.mock('@/lib/companyFeatures.server', () => ({ clearTenantCompanyFeaturesCache: jest.fn(async () => {}) }))
jest.mock('@/lib/cache', () => ({ buildCachePattern: jest.fn(() => 'test'), clearCachePattern: jest.fn(async () => {}) }))
jest.mock('@/lib/tenantContext', () => ({ clearTenantCache: jest.fn() }))
import { PATCH } from '@/app/api/superadmin/companies/[id]/route'
import { verifySuperAdmin } from '@/lib/superadminAuth'
import { getSuperadminStore, mutateCompany } from '@/lib/platform/firestoreSuperadmin.server'

let company
const request = body => new Request('https://example.test/api/superadmin/companies/company', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const params = { params: Promise.resolve({ id: 'company' }) }
beforeEach(() => {
  company = { _id: 'company', databaseName: 'talio_company_example', subscription: { plan: 'enterprise', maxUsers: 500, maxStorageGB: 100 }, features: { miraAI: true }, miraTokens: { perUserAllocation: 500 } }
  verifySuperAdmin.mockResolvedValue({ success: true, superadmin: { _id: 'admin' } })
  getSuperadminStore.mockResolvedValue({ get: async () => company })
  mutateCompany.mockImplementation(async (_database, _id, update) => { company = update(company); return company })
})
test('plan-only downgrade persists canonical features and limits', async () => {
  const response = await PATCH(request({ subscription: { plan: 'budget' } }), params)
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body.company.subscription).toMatchObject({ maxUsers: 50, maxStorageGB: 5 })
  expect(body.company.features).toMatchObject({ teamChat: true, recruitment: false, miraAI: false })
  expect(body.company.miraTokens.perUserAllocation).toBe(0)
})
test('forged named-plan overrides are not persisted', async () => {
  const response = await PATCH(request({ subscription: { plan: 'starter', maxUsers: 10000 }, features: { strategicAI: true }, miraTokens: { perUserAllocation: 10000 } }), params)
  expect(response.status).toBe(200)
  expect(company.subscription.maxUsers).toBe(100)
  expect(company.features.strategicAI).toBe(false)
  expect(company.miraTokens.perUserAllocation).toBe(100)
})
test('only Custom retains explicit negotiated configuration', async () => {
  await PATCH(request({ subscription: { plan: 'custom', maxUsers: 12, maxStorageGB: 2 }, features: { miraAI: false, teamChat: true }, miraTokens: { perUserAllocation: 30 } }), params)
  expect(company.subscription).toMatchObject({ maxUsers: 12, maxStorageGB: 2 })
  expect(company.features.miraAI).toBe(false)
  expect(company.miraTokens.perUserAllocation).toBe(0)
})
test('Enterprise retains its agreed seat cap on update and when switching tiers', async () => {
  company.subscription.plan = 'professional'
  const response = await PATCH(request({ subscription: { plan: 'enterprise', maxUsers: 1500, maxStorageGB: 9999 } }), params)
  expect(response.status).toBe(200)
  expect(company.subscription).toMatchObject({ plan: 'enterprise', maxUsers: 1500, maxStorageGB: 100 })
  await PATCH(request({ subscription: { maxUsers: 2000 } }), params)
  expect(company.subscription.maxUsers).toBe(2000)
})
test('unauthenticated requests never mutate a company', async () => {
  mutateCompany.mockClear()
  verifySuperAdmin.mockResolvedValue({ success: false, message: 'Denied' })
  expect((await PATCH(request({ subscription: { plan: 'enterprise' } }), params)).status).toBe(401)
  expect(mutateCompany).not.toHaveBeenCalled()
})
