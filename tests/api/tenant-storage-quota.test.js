jest.mock('@vercel/blob', () => ({ list: jest.fn(), head: jest.fn() }))
jest.mock('@/lib/platform/firestoreSuperadmin.server', () => ({ getSuperadminStore: jest.fn(), getTenantLegacyStorageBytes: jest.fn(async () => 0) }))
import { list } from '@vercel/blob'
import { getSuperadminStore } from '@/lib/platform/firestoreSuperadmin.server'
import { reserveTenantStorage, releaseTenantStorage } from '@/lib/platform/tenantStorageQuota.server'

const tenant = 'talio_company_test'
let rows, database
beforeEach(() => {
  rows = new Map([['tenantcompanies/company', { _id: 'company', databaseName: tenant, isActive: true, subscription: { plan: 'custom', maxStorageGB: 1 } }]])
  const tx = { get: async (name, id) => rows.get(`${name}/${id}`), create: async (name, row) => rows.set(`${name}/${row._id}`, row), replace: async (name, row) => rows.set(`${name}/${row._id}`, row) }
  let queue = Promise.resolve()
  database = { ...tx, list: async name => ({ records: name === 'tenantcompanies' ? [rows.get('tenantcompanies/company')] : [] }), transaction: fn => { const result = queue.then(() => fn(tx)); queue = result.catch(() => {}); return result } }
  getSuperadminStore.mockResolvedValue(database)
  list.mockResolvedValue({ blobs: [{ size: 100 }], hasMore: false })
})
const path = name => `tenants/${tenant}/uploads/user/${name}`
test('inventories existing objects and reserves concurrent uploads atomically', async () => {
  const results = await Promise.allSettled([reserveTenantStorage(tenant, path('one'), 800_000_000), reserveTenantStorage(tenant, path('two'), 800_000_000)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(rows.get(`tenantstoragequotas/${tenant}`).bytes).toBe(800_000_100)
})
test('duplicate paths do not allocate twice and deletion releases only once', async () => {
  await reserveTenantStorage(tenant, path('one'), 100)
  await expect(reserveTenantStorage(tenant, path('one'), 100)).rejects.toMatchObject({ status: 409 })
  await releaseTenantStorage(path('one'), 100)
  await releaseTenantStorage(path('one'), 100)
  expect(rows.get(`tenantstoragequotas/${tenant}`).bytes).toBe(100)
})
test('zero storage and malformed sizes fail closed', async () => {
  rows.get('tenantcompanies/company').subscription.maxStorageGB = 0
  await expect(reserveTenantStorage(tenant, path('one'), 1)).rejects.toMatchObject({ status: 409 })
  await expect(reserveTenantStorage(tenant, path('two'), NaN)).rejects.toMatchObject({ status: 400 })
  await expect(reserveTenantStorage(tenant, 'tenants/another/file', 10)).rejects.toMatchObject({ status: 403 })
})
test('deleting a browser upload cannot free bytes while its token is usable', async () => {
  await reserveTenantStorage(tenant, path('browser'), 100, { tokenExpiresAt: Date.now() + 600_000 })
  await releaseTenantStorage(path('browser'), 100)
  expect(rows.get(`tenantstoragequotas/${tenant}`).bytes).toBe(200)
})
test('downgrade preserves data and denies new uploads when already over cap', async () => {
  rows.set(`tenantstoragequotas/${tenant}`, { _id: tenant, bytes: 2 * 1024 ** 3 })
  await expect(reserveTenantStorage(tenant, path('one'), 1)).rejects.toMatchObject({ status: 409 })
  expect(rows.get(`tenantstoragequotas/${tenant}`).bytes).toBe(2 * 1024 ** 3)
})
