import { getFirestoreSystemDatabase } from '@/lib/platform/firestoreApplication.server'
import { getTenantBySlug } from '@/lib/tenantContext'
import { manageListing, clockDirectory } from '@/lib/faceClock/directory.server'

jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreSystemDatabase: jest.fn() }))
jest.mock('@/lib/tenantContext', () => ({ getTenantBySlug: jest.fn() }))

test('only explicit active listings with the correct tenant are projected, without private fields', async () => {
  const records = ['one', 'two', 'three', 'four'].map(_id => ({ _id, databaseName: 'db-' + _id }))
  getFirestoreSystemDatabase.mockResolvedValue({
    list: async () => ({ records }),
    getMany: async () => records.map(row => ({ ...row, name: 'Studio', slug: row._id, privateField: 'hidden',
      isActive: row._id !== 'two', serviceStatus: row._id === 'three' ? 'paused' : 'active',
      databaseName: row._id === 'four' ? 'other' : row.databaseName })),
  })
  expect(await clockDirectory()).toEqual([{ name: 'Studio', slug: 'one' }])
})

test('only the tenant admin can list its own enabled clock', async () => {
  const auth = { user: { role: 'employee' }, tenant: { companySlug: 'one', databaseName: 'db-one' },
    database: { get: async () => ({ enabled: true }) } }
  await expect(manageListing(auth, true)).rejects.toMatchObject({ status: 403 })
  auth.user.role = 'admin'
  getTenantBySlug.mockResolvedValueOnce({ id: 'one', databaseName: 'db-other' })
  await expect(manageListing(auth, true)).rejects.toMatchObject({ status: 403 })
  getTenantBySlug.mockResolvedValue({ id: 'one', databaseName: 'db-one' })
  const create = jest.fn()
  getFirestoreSystemDatabase.mockResolvedValue({ transaction: fn => fn({ get: async () => null, create }) })
  await expect(manageListing(auth, true)).resolves.toEqual({ listed: true })
  expect(create).toHaveBeenCalledWith('faceclocklistings', { _id: 'one', databaseName: 'db-one' })
})
