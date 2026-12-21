import { randomUUID } from 'node:crypto'
import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { POST } from '@/app/api/attendance/desktop-session/route'
import { GET } from '@/app/api/cron/desktop-watchdog/route'
import { getAuthAndDatabase } from '@/lib/auth'
import { HRMS_MODULE_KEYS } from '@/lib/hrms/moduleRegistry'
import { sendEmail } from '@/lib/mailer'
import { enqueueBackgroundJob } from '@/lib/platform/firestoreBackgroundJobs.server'
import { getActiveCompanies } from '@/lib/platform/firestoreSuperadmin.server'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { expireDesktopSession, recordDesktopEvent, WATCHDOG_STORE } from '@/lib/services/desktopWatchdog.server'
import { runDesktopWatchdog } from '@/lib/services/desktopAlerts.server'
import { createDesktopSession } from '../../desktop-app/src/desktopSession'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/mailer', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/platform/firestoreBackgroundJobs.server', () => ({ enqueueBackgroundJob: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/platform/firestoreSuperadmin.server', () => ({ getActiveCompanies: jest.fn(), getSuperadminStore: jest.fn() }))
jest.mock('@/lib/pushNotification', () => ({}))

const base = new Date('2026-12-18T12:00:00Z')
const at = minutes => new Date(+base + minutes * 60000)
const user = { _id: 'u', employeeId: 'e', email: 'test@example.org', isActive: true }
const shift = { _id: 's', employee: 'e', date: at(-12 * 60), checkIn: at(-420), status: 'in-progress' }
const heartbeat = { action: 'heartbeat', platform: 'win32', sessionId: randomUUID() }
const quit = { ...heartbeat, action: 'quit', attendanceId: 's' }
const other = { ...heartbeat, platform: 'linux', sessionId: randomUUID() }
let db
const event = (body, minute = 0) => recordDesktopEvent(db, user, body, at(minute))
const sweep = minute => runDesktopWatchdog(db, at(minute), Infinity)
const incidents = () => db.count('desktopincidents')
beforeEach(() => {
  jest.clearAllMocks()
  db = workflowStore({
    users: [user, { _id: 'admin', role: 'admin', isActive: true }, { _id: 'old', role: 'admin', isActive: false }],
    employees: [{ _id: 'e', userId: 'u', firstName: 'Test' }],
    attendances: [shift],
    companies: [{ _id: 'c', timezone: 'UTC' }],
  })
  db.databaseName = 'talio_company_example'
})

test('only the last desktop can check out, uses server time, and a duplicate cannot repeat delivery', async () => {
  await event(heartbeat)
  await event(other)
  await event(quit, 1)
  expect(await incidents()).toBe(0)
  expect((await db.get('attendances', 's')).checkOut).toBeUndefined()
  const last = { ...quit, sessionId: other.sessionId, platform: other.platform, checkOut: at(-100) }
  const results = await Promise.all([event(last, 2), event(last, 2)])
  expect(results.map(r => r.checkedOut)).toEqual([true, false])
  expect(await db.get('attendances', 's')).toMatchObject({
    checkOut: at(2), autoCheckedOut: true, autoCheckoutReason: 'desktop_quit', status: 'present',
  })
  expect(await incidents()).toBe(1)
  await Promise.all([sweep(3), sweep(3)])
  await sweep(12)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: user.email, text: expect.stringContaining('checked out automatically') }))
  expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
  expect(enqueueBackgroundJob).toHaveBeenCalledWith('notification', expect.objectContaining({
    databaseName: db.databaseName, userIds: ['admin'], data: expect.objectContaining({ reason: 'desktop_quit' }),
  }), expect.objectContaining({ id: expect.stringMatching(/^desktop-/) }))
})

test('missed heartbeats alert once per outage without changing attendance; reconnect rearms', async () => {
  await event(heartbeat)
  await sweep(4)
  expect(await incidents()).toBe(0)
  await sweep(5)
  await sweep(7)
  expect(await incidents()).toBe(1)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sendEmail.mock.calls[0][0].text).toContain('attendance was not changed')
  expect(await db.get('attendances', 's')).toEqual(shift)
  await event(heartbeat, 8)
  await sweep(13)
  expect(sendEmail).toHaveBeenCalledTimes(2)
})

test('quit and warning creation roll back together', async () => {
  await event(heartbeat)
  db.failCreate = 'desktopincidents'
  await expect(event(quit)).rejects.toThrow('Simulated write failure')
  expect(await db.get('attendances', 's')).toEqual(shift)
  expect(await db.get('desktopsessions', 'u')).toBeTruthy()
})

test('a stale sweep cannot override a fresh heartbeat or a regular checkout', async () => {
  await event(heartbeat)
  await event(heartbeat, 4)
  expect(await expireDesktopSession(db, 'u', at(6))).toBe(false)
  await db.mutate('attendances', 's', row => ({ ...row, checkOut: at(7), status: 'present' }))
  await sweep(12)
  expect(await incidents()).toBe(0)
  expect(await event(heartbeat, 14)).toMatchObject({ monitored: false })
  expect(await db.get('desktopsessions', 'u')).toBeNull()
})

test.each(['suspend', 'maintenance'])('%s extends grace but does not check out', async action => {
  await event(heartbeat)
  await event({ ...quit, action }, 1)
  await sweep(12)
  await event(heartbeat, 13)
  await sweep(17)
  expect(await incidents()).toBe(0)
  expect(await db.get('attendances', 's')).toEqual(shift)
})

test('unregistered, expired, mismatched and stale closes are rejected', async () => {
  await expect(event(quit)).rejects.toMatchObject({ status: 409 })
  await event(heartbeat)
  await expect(event({ ...quit, attendanceId: 'other' })).rejects.toMatchObject({ status: 409 })
  await expect(event({ ...quit, sessionId: other.sessionId })).rejects.toMatchObject({ status: 409 })
  await expect(event(quit, 6)).rejects.toMatchObject({ status: 409 })
  await db.mutate('attendances', 's', row => ({ ...row, checkIn: at(-200) }))
  await expect(event(quit, 2)).rejects.toMatchObject({ status: 409 })
  expect(await incidents()).toBe(0)
})

test.each(['mail', 'inbox'])('retries a failed %s channel without repeating its successful counterpart', async channel => {
  const failed = channel === 'mail' ? sendEmail : enqueueBackgroundJob
  const otherChannel = channel === 'mail' ? enqueueBackgroundJob : sendEmail
  failed.mockRejectedValueOnce(new Error('delivery unavailable'))
  await event(heartbeat)
  expect(await sweep(6)).toMatchObject({ retry: 1 })
  await sweep(6)
  expect(await sweep(7)).toMatchObject({ sent: 1 })
  expect(failed).toHaveBeenCalledTimes(2)
  expect(otherChannel).toHaveBeenCalledTimes(1)
})

test('approved early leave is preserved', async () => {
  await db.create('leaves', { _id: 'l', employee: 'e', requestType: 'early_leave', status: 'approved', startDate: at(-600), endDate: at(300) })
  await event(heartbeat)
  await event(quit)
  expect(await db.get('attendances', 's')).toMatchObject({ earlyLeaveApproved: true, earlyLeaveRequest: 'l', status: 'present' })
})

const api = (body, token = 'Bearer sample') => new Request('https://example.test/api/attendance/desktop-session', {
  method: 'POST', headers: { authorization: token }, body: JSON.stringify(body),
})
test('heartbeat requires bearer auth, respects plan denial and cannot choose the user, shift or tenant', async () => {
  expect((await POST(api(heartbeat, ''))).status).toBe(401)
  expect(getAuthAndDatabase).not.toHaveBeenCalled()
  getAuthAndDatabase.mockResolvedValueOnce({ success: false, status: 403 })
  expect((await POST(api(heartbeat))).status).toBe(403)
  getAuthAndDatabase.mockResolvedValue({ success: true, user, database: db })
  expect((await POST(api({ ...heartbeat, platform: 'browser' }))).status).toBe(400)
  expect((await POST(api({ ...heartbeat, action: 'checkout' }))).status).toBe(400)
  await db.mutate('attendances', 's', row => ({ ...row, date: new Date(), checkIn: new Date(Date.now() - 60000) }))
  const response = await POST(api({ ...heartbeat, userId: 'admin', employeeId: 'x', databaseName: 'other', attendanceId: 'bogus' }))
  expect(await response.json()).toMatchObject({ monitored: true, attendanceId: 's' })
  expect(await db.get('desktopsessions', 'admin')).toBeNull()
  expect(await db.get('desktopsessions', 'u')).toMatchObject({ employeeId: 'e' })
  expect(getAuthAndDatabase).toHaveBeenCalledWith(expect.anything(), WATCHDOG_STORE)
})

test('scheduler fails closed and processes only active, eligible tenants', async () => {
  const previous = process.env.CRON_SECRET
  process.env.CRON_SECRET = 'watchdog-test-only'
  try {
    const url = 'https://example.test/api/cron/desktop-watchdog'
    expect((await GET(new Request(url))).status).toBe(401)
    expect(getActiveCompanies).not.toHaveBeenCalled()
    const company = { databaseName: db.databaseName, isSetupComplete: true, serviceStatus: 'active', features: { gpsAttendance: true } }
    getActiveCompanies.mockResolvedValue([company, { ...company, serviceStatus: 'paused' },
      { ...company, features: Object.fromEntries(HRMS_MODULE_KEYS.map(key => [key, false])) }])
    getFirestoreTenantDatabase.mockResolvedValue(db)
    const response = await GET(new Request(url, { headers: { authorization: 'Bearer watchdog-test-only' } }))
    expect(await response.json()).toMatchObject({ success: true, tenants: 1 })
    expect(getFirestoreTenantDatabase).toHaveBeenCalledTimes(1)
    expect(getFirestoreTenantDatabase).toHaveBeenCalledWith(db.databaseName, WATCHDOG_STORE)
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = previous
  }
})

test.each(['darwin', 'win32', 'linux'])('%s: desktop sign-in through checkout, scheduled warning and admin handoff', async platform => {
  const current = new Date()
  await db.mutate('attendances', 's', row => ({ ...row, date: current, checkIn: new Date(+current - 3600000) }))
  getAuthAndDatabase.mockResolvedValue({ success: true, user, database: db })
  const client = createDesktopSession({
    baseUrl: 'https://example.test', platform, sessionId: randomUUID(), onStatus: jest.fn(),
    fetch: (url, options) => POST(new Request(url, options)),
  })
  try {
    await client.start('sample')
    const row = await db.get('desktopsessions', 'u')
    expect(row.devices[0].platform).toBe(platform)
    expect(await client.pause('quit')).toMatchObject({ checkedOut: true })
    expect(await db.get('desktopsessions', 'u')).toBeNull()
    expect(await db.get('attendances', 's')).toMatchObject({ autoCheckoutReason: 'desktop_quit' })
    expect(sendEmail).not.toHaveBeenCalled()
    const result = await runDesktopWatchdog(db, new Date(), Infinity)
    expect(result).toMatchObject({ sent: 1, errors: 0 })
    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
  } finally { client.stop() }
})
