import { randomUUID } from 'node:crypto'
import { attendanceSessionClient } from '@/lib/platform/mobileDevice'
import { memoryMongoDriver } from '../helpers/mongoDriver'
import { createMongoDatabase } from '@/lib/platform/mongoStore.server'
import { WATCHDOG_STORE } from '@/lib/services/desktopWatchdog.server'
import { getAuthAndDatabase } from '@/lib/auth'
import { generateSmartContent } from '@/lib/promptEngine'
import { afterAttendanceResponse } from '@/lib/attendancePostResponse'
import { POST as review } from '@/app/api/employees/desktop-clock/route'
import { POST as punch } from '@/app/api/attendance/route'
import { POST as desktop } from '@/app/api/attendance/desktop-session/route'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/companyFeatures.server', () => ({ checkTenantFeatureAccess: async () => ({ success: true }) }))
jest.mock('@/lib/security/rateLimiter', () => ({ rateLimit: async () => ({ allowed: true }) }))
jest.mock('@/lib/promptEngine', () => ({ generateSmartContent: jest.fn() }))
jest.mock('@/lib/attendancePostResponse', () => ({ afterAttendanceResponse: jest.fn() }))
jest.mock('@/lib/queryCache', () => ({ __esModule: true, default: { clearPattern: jest.fn() } }))
jest.mock('@/lib/cache', () => ({ buildCachePattern: jest.fn(), clearCachePattern: jest.fn() }))
jest.mock('@/lib/activityLogger', () => ({ logActivity: jest.fn() }))
jest.mock('@/lib/mailer', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/pushNotification', () => ({ sendPushToUser: jest.fn() }))
jest.mock('@/lib/realtimeEvents', () => ({ emitAttendanceUpdate: jest.fn(), emitRealtimeEvent: jest.fn(), REALTIME_EVENTS: {} }))
jest.mock('@/lib/roleNews', () => ({}))
jest.mock('@/lib/productivityMosaic', () => ({}))

const employeeId = 'a'.repeat(24), designation = 'b'.repeat(24)
const employee = { _id: employeeId, firstName: 'Fictional', designation, status: 'active', userId: 'abc' }
const user = { _id: 'abc', employeeId, role: 'employee' }
const admin = { _id: 'admin', role: 'admin' }
const heartbeat = { sessionId: randomUUID(), platform: 'darwin', action: 'heartbeat' }
const denied = { success: false, reason: 'desktop_required', message: 'You need to activate your desktop to check in properly.' }
let db
test.each([
  ['Mozilla/5.0 Talio/6.0.40 Chrome/130 Electron/33.1', 'desktop'],
  ['Mozilla/5.0 talio-desktop/6.0.40 Electron/33.1', 'desktop'],
  ['TalioMobile/Android', 'android'], ['TalioMobile/iOS', 'ios'],
  ['Mozilla/5.0 (iPhone) Mobile/15', 'ios'], ['Mozilla/5.0 (Linux; Android 15)', 'android'],
  ['Mozilla/5.0 Electron/33.1', 'web'], ['node-fetch', 'web'], [undefined, 'web'],
])('classifies saved login agent %s as %s', (agent, expected) => {
  expect(attendanceSessionClient(agent)).toBe(expected)
})

function send(handler, actor, body, agent = 'TalioMobile/Android') {
  getAuthAndDatabase.mockResolvedValueOnce({ success: true, user: actor, database: db, tenant: { databaseName: db.databaseName } })
  return handler(new Request('https://fictional.invalid/api/' + (handler === review ? 'employees/desktop-clock' : 'attendance'), {
    method: 'POST', headers: { authorization: 'Bearer fixture', 'user-agent': agent }, body: JSON.stringify(body),
  }))
}
const rule = async (action, data = {}, actor = admin) => (await send(review, actor, { employeeId, action, ...data })).json()
async function setRule(decision) {
  const { review } = await rule('read')
  expect(await rule('save', { ...review, decision })).toMatchObject({ success: true, review: { decision } })
}
const pulse = (event = heartbeat) => send(desktop, { ...user, sessionClient: 'desktop', sessionRecordId: 'native' }, event, 'node-fetch')
const clock = (sessionClient = 'android', type = 'clock-in', agent) => send(punch, { ...user, sessionClient },
  { employeeId, type, latitude: 0, longitude: 0, accuracy: 10, locationSource: 'gps', desktopActive: true, decision: 'exception' }, agent)

beforeEach(async () => {
  jest.clearAllMocks()
  jest.useFakeTimers({ now: Date.parse('2026-12-24T09:00:00Z') })
  db = createMongoDatabase({ ...memoryMongoDriver(), dataset: 'fictional', databaseName: 'talio_company_demo', ...WATCHDOG_STORE })
  await db.create('employees', employee)
  await db.create('designations', { _id: designation, title: 'Graphic designer' })
  await db.create('companysettings', { _id: 'settings', timezone: 'UTC', workingDays: ['thursday'] })
  await db.create('usersessions', { _id: 'native', user: user._id, isActive: true, expiresAt: new Date(Date.now() + 86400000) })
})
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks() })

test('AI sees only the canonical title and a suggestion never restricts a phone or writes a review', async () => {
  const initial = await db.get('employees', employeeId)
  generateSmartContent.mockResolvedValueOnce('desk')
  const data = await rule('suggest', { title: 'Other', decision: 'required' })
  expect(data).toMatchObject({ suggestion: 'desk', review: { decision: 'unreviewed' } })
  expect(generateSmartContent.mock.calls[0][0]).toBe(JSON.stringify({ title: 'Graphic designer' }))
  expect(await db.count('desktopclockreviews')).toBe(0)
  expect((await clock()).status).toBe(200)
  expect(await db.get('employees', employeeId)).toEqual(initial)
})

test('offline blocks without side effects, desktop activation permits one retry and phone clock-out stays independent', async () => {
  await setRule('required')
  const failed = await clock('ios', 'clock-in', 'Other')
  expect(failed.status).toBe(403)
  expect(await failed.json()).toEqual(denied)
  expect(await db.count('attendances')).toBe(0)
  expect(afterAttendanceResponse).not.toHaveBeenCalled()
  expect((await pulse()).status).toBe(200)
  expect((await clock()).status).toBe(200)
  expect(await db.count('attendances')).toBe(1)
  jest.advanceTimersByTime(8 * 3600000)
  expect((await clock('ios', 'clock-out')).status).toBe(200)
  expect(generateSmartContent).not.toHaveBeenCalled()
})

test.each(['stale', 'paused', 'offline', 'future', 'expired', 'revoked', 'other employee', 'other user', 'browser', 'failed lookup'])(
  '%s presence is not an active desktop', async scenario => {
    await setRule('required')
    await pulse()
    if (scenario === 'offline') await pulse({ ...heartbeat, unavailable: true })
    if (scenario === 'revoked') await db.mutate('usersessions', 'native', row => ({ ...row, isActive: false }))
    if (scenario === 'other user') await db.mutate('usersessions', 'native', row => ({ ...row, user: 'another' }))
    await db.mutate('desktopavailability', user._id, row => {
      const device = row.devices[0]
      if (scenario === 'other employee') row.employeeId = 'wrong'
      if (scenario === 'stale') device.lastSeen = new Date(Date.now() - 90000)
      if (scenario === 'paused') device.paused = true
      if (scenario === 'future') device.lastSeen = new Date(Date.now() + 5000)
      if (scenario === 'expired') device.until = new Date()
      if (scenario === 'browser') device.platform = 'web'
      return row
    })
    if (scenario === 'failed lookup') {
      const run = db.transaction.bind(db)
      db = { ...db, transaction: callback => run(tx => callback({ ...tx, get: (name, id) => {
        if (name === 'desktopavailability') throw new Error('Offline')
        return tx.get(name, id)
      } })) }
    }
    expect(await (await clock()).json()).toEqual(denied)
    expect(await db.count('attendances')).toBe(0)
  })

test('a monitored desktop needs a fresh heartbeat even during the watchdog grace period, with no redundant reminder on success', async () => {
  await setRule('required')
  const device = { id: heartbeat.sessionId, platform: 'linux', loginId: 'native', until: new Date(Date.now() + 300000) }
  await db.create('desktopsessions', { _id: user._id, employeeId, devices: [{ ...device, lastSeen: new Date(Date.now() - 92000) }] })
  expect(await (await clock()).json()).toEqual(denied)
  await db.mutate('desktopsessions', user._id, row => ({ ...row, devices: [{ ...device, lastSeen: new Date() }] }))
  const saved = await (await clock()).json()
  expect(saved.success).toBe(true)
  expect(saved.desktopReminder).toBeUndefined()
})

test('a second active desktop is enough, but a phone cannot register itself', async () => {
  await setRule('required')
  expect((await send(desktop, { ...user, sessionClient: 'android' }, heartbeat)).status).toBe(403)
  await pulse()
  await pulse({ ...heartbeat, sessionId: randomUUID(), platform: 'win32' })
  await pulse({ ...heartbeat, unavailable: true })
  expect((await clock()).status).toBe(200)
})

test.each(['not-required', 'exception', 'unreviewed'])('%s lifts a requirement, and stale admin edits fail', async choice => {
  await setRule('required')
  const { review } = await rule('read')
  await setRule(choice)
  expect((await rule('save', { ...review, decision: 'required' })).success).toBe(false)
  expect((await clock()).status).toBe(200)
})

test('a changed designation needs a new confirmation', async () => {
  await setRule('required')
  await db.mutate('designations', designation, row => ({ ...row, title: 'Field sales' }))
  expect((await rule('read')).review).toMatchObject({ changed: true, decision: 'unreviewed' })
  expect((await clock()).status).toBe(200)
})

test('non-admin cannot read, request or save tags; AI failures still allow manual review', async () => {
  for (const action of ['read', 'suggest', 'save']) {
    expect((await rule(action, { decision: 'required' }, { ...user, role: 'hr' })).success).toBe(false)
  }
  expect(generateSmartContent).not.toHaveBeenCalled()
  generateSmartContent.mockRejectedValueOnce(new Error('offline'))
  expect((await rule('suggest')).suggestion).toBe('unavailable')
  await setRule('required')
  expect((await clock('desktop', 'clock-in', 'Talio/6 Electron/36')).status).toBe(200)
})
