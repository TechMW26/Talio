import { getProductivitySettings, saveProductivitySettings } from '@/lib/productivitySettings.server'
import { GET, PUT } from '@/app/api/settings/productivity/route'
import { getAuthAndDatabase } from '@/lib/auth'
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('next/server', () => ({ NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } }))
const admin = { _id: 'admin-1', role: 'admin', isActive: true }
let db, records
beforeEach(() => {
  records = new Map([['users/admin-1', admin]])
  db = {
    get: jest.fn(async (collection, id) => records.get(`${collection}/${id}`)),
    create: jest.fn(async (collection, row) => records.set(`${collection}/${row._id}`, row)),
    replace: jest.fn(async (collection, row) => records.set(`${collection}/${row._id}`, row)),
    transaction: async callback => callback(db),
  }
  getAuthAndDatabase.mockResolvedValue({ success: true, database: db, user: admin })
})
test('missing tenant policy preserves existing behavior with a single direct lookup', async () => {
  expect(await getProductivitySettings(db)).toEqual({ screenshotsEnabled: true, allowClockedOutScreenshots: false, updatedAt: null })
  expect(db.get).toHaveBeenCalledWith('servicesettings', 'productivity')
  expect(db.get).toHaveBeenCalledTimes(1)
})
test('admin can disable then re-enable without duplicate setting documents', async () => {
  await saveProductivitySettings(db, admin, false)
  expect((await getProductivitySettings(db)).screenshotsEnabled).toBe(false)
  await saveProductivitySettings(db, admin, true)
  expect((await getProductivitySettings(db)).screenshotsEnabled).toBe(true)
  expect(db.create).toHaveBeenCalledTimes(1)
  expect(db.replace).toHaveBeenCalledTimes(1)
})
test.each(['hr', 'employee', 'manager'])('%s cannot modify organisation policy', async role => {
  await expect(saveProductivitySettings(db, { ...admin, role }, false)).rejects.toMatchObject({ status: 403 })
  expect(db.create).not.toHaveBeenCalled()
})
test('revoked or inactive admin fails within the transaction', async () => {
  records.set('users/admin-1', { ...admin, isActive: false })
  await expect(saveProductivitySettings(db, admin, false)).rejects.toMatchObject({ status: 403 })
})
test.each([null, 'false', 0, undefined])('rejects nonboolean %s', async value => {
  await expect(saveProductivitySettings(db, admin, value)).rejects.toMatchObject({ status: 400 })
})
test('tenant policies are independent', async () => {
  await saveProductivitySettings(db, admin, false)
  expect((await getProductivitySettings({ get: async () => null })).screenshotsEnabled).toBe(true)
})
test('opt-in survives legacy saves but disabling the master clears it', async () => {
  const put = allowClockedOutScreenshots => PUT({ json: async () => ({ screenshotsEnabled: true, allowClockedOutScreenshots }) })
  expect((await put('yes')).status).toBe(400)
  expect((await (await put(true)).json()).data.allowClockedOutScreenshots).toBe(true)
  expect((await saveProductivitySettings(db, admin, true)).allowClockedOutScreenshots).toBe(true)
  expect((await saveProductivitySettings(db, admin, false, true)).allowClockedOutScreenshots).toBe(false)
  expect((await saveProductivitySettings(db, admin, true)).allowClockedOutScreenshots).toBe(false)
})
test('desktop preflight matches only a current assigned laptop within configured hours in this tenant', async () => {
  const user = { _id: 'u1', employeeId: 'e1', role: 'employee', isActive: true }
  const laptop = { _id: 'l1', status: 'assigned', assignedTo: 'e1', category: 'laptop' }
  const company = { timezone: 'UTC', workingHours: { checkInTime: '09:00', checkOutTime: '17:00' } }
  const tables = { assets: [laptop], companies: [company], companysettings: [] }
  db.list = jest.fn(async name => ({ records: tables[name] }))
  records.set('users/u1', user)
  getAuthAndDatabase.mockResolvedValue({ success: true, database: db, user })
  const allowed = async () => (await (await GET({ headers: new Headers({ 'x-talio-asset-code': 'LT-01' }) })).json()).data.assetCaptureAllowed
  jest.useFakeTimers().setSystemTime(new Date('2026-09-28T10:00:00Z'))
  try {
    expect(await allowed()).toBe(false)
    await saveProductivitySettings(db, admin, true, true)
    expect(await allowed()).toBe(true)
    expect(db.list).toHaveBeenCalledWith('assets', { filters: [{ field: 'assetCodeNormalized', operator: '==', value: 'lt-01' }], limit: 2 })
    for (const assets of [[], [laptop, laptop], [{ ...laptop, assignedTo: 'e2' }], [{ ...laptop, status: 'returned' }], [{ ...laptop, category: 'phone' }]]) {
      tables.assets = assets
      expect(await allowed()).toBe(false)
    }
    tables.assets = [laptop]
    for (const change of [{ role: 'hr' }, { role: 'admin' }, { isActive: false }, { employeeId: null }]) {
      records.set('users/u1', { ...user, ...change })
      expect(await allowed()).toBe(false)
    }
    records.set('users/u1', user)
    jest.setSystemTime(new Date('2026-09-28T18:00:00Z'))
    expect(await allowed()).toBe(false)
    tables.companies = []
    expect(await allowed()).toBe(false)
  } finally { jest.useRealTimers() }
})
test('routes enforce authentication, disable caching and handle malformed JSON', async () => {
  const response = await GET({})
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect((await PUT({ json: async () => { throw new SyntaxError() } })).status).toBe(400)
  getAuthAndDatabase.mockResolvedValue({ success: false })
  expect((await GET({})).status).toBe(401)
})
