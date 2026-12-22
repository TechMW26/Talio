const mockAfter = []
jest.mock('next/server', () => ({
  after: fn => mockAfter.push(fn),
  NextResponse: { json: (body, options = {}) => new Response(JSON.stringify(body), { status: options.status || 200, headers: options.headers }) },
}))
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/platform/firestoreAttendancePunch.server', () => ({ saveAttendancePunch: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/queryCache', () => ({ __esModule: true, default: { clearPattern: jest.fn() } }))
jest.mock('@/lib/cache', () => ({ buildCachePattern: jest.fn(x => JSON.stringify(x)), clearCachePattern: jest.fn() }))
jest.mock('@/lib/activityLogger', () => ({ logActivity: jest.fn() }))
jest.mock('@/lib/mailer', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/pushNotification', () => ({ sendPushToUser: jest.fn() }))
jest.mock('@/lib/geocoding', () => ({ ...jest.requireActual('@/lib/geocoding'), reverseGeocode: jest.fn() }))
jest.mock('@/lib/realtimeEvents', () => ({ emitAttendanceUpdate: jest.fn(), emitDashboardRefresh: jest.fn(), emitRealtimeEvent: jest.fn(), REALTIME_EVENTS: {} }))
jest.mock('@/lib/roleNews', () => ({ buildSearchQuery: jest.fn(), fetchRoleNews: jest.fn() }))
jest.mock('@/lib/productivityMosaic', () => ({ createDailyMosaicOnCheckout: jest.fn() }))
jest.mock('@/lib/geofencing', () => ({ evaluateEmployeeGeofence: jest.fn(), toGeofenceResponse: x => x }))

import { saveAttendancePunch } from '@/lib/platform/firestoreAttendancePunch.server'
import { POST } from '@/app/api/attendance/route'
import { getAuthAndDatabase } from '@/lib/auth'
import { evaluateEmployeeGeofence } from '@/lib/geofencing'
import { reverseGeocode } from '@/lib/geocoding'
import { sendEmail } from '@/lib/mailer'
import { sendPushToUser } from '@/lib/pushNotification'
import { fetchRoleNews } from '@/lib/roleNews'
import { createDailyMosaicOnCheckout } from '@/lib/productivityMosaic'
import { clearCachePattern } from '@/lib/cache'

const employeeId = '507f1f77bcf86cd799439011'
const attendanceId = '507f1f77bcf86cd799439012'
let database, record, employee
const request = (type, overrides = {}, agent = '') => new Request('https://talio.test/api/attendance', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': agent },
  body: JSON.stringify({ employeeId, type, latitude: 0, longitude: 0, accuracy: 20, locationSource: 'gps', ...overrides }),
})

beforeEach(() => {
  jest.clearAllMocks()
  mockAfter.length = 0
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
  employee = { _id: employeeId, userId: 'user1', email: 'synthetic@example.invalid', firstName: 'Synthetic' }
  record = { _id: attendanceId, employee: employeeId, checkIn: new Date(Date.now() - 8 * 3600000), location: {} }
  database = {
    databaseName: 'talio_company_test',
    get: jest.fn(async (collection) => collection === 'employees' ? employee : null),
    list: jest.fn(async (collection) => ({ records: collection === 'companysettings' ? [{ workingDays: ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'], timezone: 'Asia/Kolkata' }] : collection === 'attendances' ? (record ? [record] : []) : [], nextCursor: null })),
    mutate: jest.fn(async (collection, id, change) => { record = change(record); return record }),
  }
  saveAttendancePunch.mockImplementation(async (db, { changes }) => {
    record = { ...record, ...changes, _id: attendanceId, employee: employeeId }
    return record
  })
  getAuthAndDatabase.mockResolvedValue({ success: true, user: { _id: 'user1', employeeId }, database, tenant: { databaseName: database.databaseName } })
  evaluateEmployeeGeofence.mockResolvedValue({ enabled: false, allowed: true, withinGeofence: false })
  // Intentionally hung providers: the response must not await any of them.
  for (const provider of [reverseGeocode, sendEmail, sendPushToUser, fetchRoleNews, createDailyMosaicOnCheckout]) provider.mockImplementation(() => new Promise(() => {}))
  clearCachePattern.mockResolvedValue(undefined)
})
afterEach(() => jest.restoreAllMocks())

test.each(['clock-in', 'clock-out'])('%s returns persisted attendance without waiting for external integrations', async type => {
  if (type === 'clock-in') record = null
  const response = await POST(request(type))
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body.success).toBe(true)
  expect(response.headers.get('server-timing')).toMatch(/^attendance;dur=\d+\.\d$/)
  expect(body.data[type === 'clock-in' ? 'checkIn' : 'checkOut']).toBeTruthy()
  expect(saveAttendancePunch).toHaveBeenCalledTimes(1)
  for (const provider of [reverseGeocode, sendEmail, sendPushToUser, fetchRoleNews, createDailyMosaicOnCheckout]) expect(provider).not.toHaveBeenCalled()
  expect(mockAfter.length).toBe(type === 'clock-in' ? 2 : 3)
  expect(clearCachePattern).toHaveBeenCalledTimes(4)
})

test('one shift creates and closes the same attendance record, rejecting duplicate punches', async () => {
  record = null
  // Run the real punch transaction. Return independent snapshots as Firestore does,
  // so mutating the route's checkout object cannot change the stored check-in.
  saveAttendancePunch.mockImplementation(jest.requireActual('@/lib/platform/firestoreAttendancePunch.server').saveAttendancePunch)
  const list = database.list.getMockImplementation()
  database.list.mockImplementation(async (...args) => structuredClone(await list(...args)))
  const create = jest.fn((_, value) => { record = structuredClone(value) })
  const replace = jest.fn((_, value) => { record = structuredClone(value) })
  database.transaction = fn => fn({ get: database.get, list: database.list, create, replace })

  jest.useFakeTimers({ now: new Date('2026-10-05T04:00:00Z') })
  try {
    const start = await (await POST(request('clock-in', {}, 'TalioMobile/Android'))).json()
    expect(start.success).toBe(true)
    expect(start.data.status).toBe('in-progress')
    expect(start.data.checkIn).toBe('2026-10-05T04:00:00.000Z')
    expect(record._id).toBe(start.data._id)
    expect(record.checkOut).toBeFalsy()
    expect((await POST(request('clock-in'))).status).toBe(400)

    jest.setSystemTime(new Date('2026-10-05T12:00:00Z'))
    const end = await (await POST(request('clock-out'))).json()
    expect(end.success).toBe(true)
    expect(end.data).toMatchObject({
      _id: start.data._id, checkIn: start.data.checkIn, checkOut: '2026-10-05T12:00:00.000Z',
      status: 'present', totalLoggedHours: 8,
    })
    expect(record.checkOut.toISOString()).toBe(end.data.checkOut)
    expect((await POST(request('clock-out'))).status).toBe(400)
    expect(create).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})

test.each(['TalioMobile/Android', 'iPhone', 'iPad', 'Macintosh Mobile/15E148'])('%s: mobile check-in is saved before a non-blocking reminder', async agent => {
  record = null
  const body = await (await POST(request('clock-in', {}, agent))).json()
  expect(body.success).toBe(true)
  expect(body.desktopReminder).toMatch(/open Talio on your desktop/)
  expect(body.message).toContain(body.desktopReminder)
  expect(body.data.mobileCheckInAt).toEqual(body.data.checkIn)
  expect(body.data.checkOut).toBeFalsy()
  expect(database.get).toHaveBeenCalledWith('desktopavailability', 'user1')
})

test('a desktop punch cannot opt into mobile presence with body fields', async () => {
  record = null
  const body = await (await POST(request('clock-in', { mobileCheckInAt: new Date(), platform: 'android' }, 'Electron/35'))).json()
  expect(body.desktopReminder).toBeUndefined()
  expect(body.data.mobileCheckInAt).toBeNull()
  expect(database.get).not.toHaveBeenCalledWith('desktopavailability', 'user1')
})

test.each(['available', 'timeout', 'error'])('desktop lookup %s never blocks or rolls back a mobile check-in', async state => {
  record = null
  const get = database.get.getMockImplementation()
  database.get.mockImplementation((name, id) => {
    if (name !== 'desktopavailability') return get(name, id)
    expect(record?.checkIn).toBeTruthy()
    if (state === 'timeout') return new Promise(() => {})
    if (state === 'error') throw Error('Unavailable')
    return { employeeId, devices: [{ until: new Date(Date.now() + 60000) }] }
  })
  const response = await POST(request('clock-in', {}, 'Android'))
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(Boolean(body.desktopReminder)).toBe(state !== 'available')
  expect(body.data.status).toBe('in-progress')
  expect(saveAttendancePunch).toHaveBeenCalledTimes(1)
})

test('geofence rejection cannot save a punch or schedule follow-ups', async () => {
  record = null
  evaluateEmployeeGeofence.mockResolvedValue({ enabled: true, allowed: false, code: 'OUTSIDE_GEOFENCE', message: 'Outside' })
  expect((await POST(request('clock-in'))).status).toBe(403)
  expect(saveAttendancePunch).not.toHaveBeenCalled()
  expect(mockAfter).toHaveLength(0)
})

test('unauthorized employee cannot be punched', async () => {
  const auth = await getAuthAndDatabase()
  auth.user.employeeId = '507f1f77bcf86cd799439099'
  expect((await POST(request('clock-in'))).status).toBe(403)
  expect(saveAttendancePunch).not.toHaveBeenCalled()
  expect(mockAfter).toHaveLength(0)
})

test('duplicate check-in is rejected before side effects', async () => {
  expect((await POST(request('clock-in'))).status).toBe(400)
  expect(saveAttendancePunch).not.toHaveBeenCalled()
  expect(mockAfter).toHaveLength(0)
})

test('failed persistence never acknowledges success or schedules integrations', async () => {
  saveAttendancePunch.mockRejectedValue(new Error('Database unavailable'))
  expect((await POST(request('clock-out'))).status).toBe(500)
  expect(mockAfter).toHaveLength(0)
})

test('address enrichment runs after response and only updates the captured location', async () => {
  const response = await POST(request('clock-out'))
  const saved = await response.json()
  reverseGeocode.mockResolvedValue({ success: true, address: 'Resolved address', details: { city: 'Test' } })
  await mockAfter[0]()
  expect(database.mutate).toHaveBeenCalledWith('attendances', attendanceId, expect.any(Function))
  expect(record.location.checkOut.address).toBe('Resolved address')
  expect(saveAttendancePunch).toHaveBeenCalledTimes(1)
})

test('cache outage after persistence is not returned as a failed punch', async () => {
  clearCachePattern.mockRejectedValue(new Error('Redis unavailable'))
  expect((await POST(request('clock-out'))).status).toBe(200)
})

test('failed background geocoding cannot undo the saved checkout', async () => {
  const response = await POST(request('clock-out'))
  reverseGeocode.mockRejectedValue(new Error('Provider unavailable'))
  await expect(mockAfter[0]()).resolves.toBeUndefined()
  expect(response.status).toBe(200)
  expect(saveAttendancePunch).toHaveBeenCalledTimes(1)
  expect(database.mutate).not.toHaveBeenCalled()
})
