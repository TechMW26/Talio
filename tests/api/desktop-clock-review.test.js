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
import { POST as setup } from '@/app/api/attendance/watchdog/route'
import { POST as signal } from '@/app/api/attendance/watchdog/pulse/route'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/companyFeatures.server', () => ({ checkTenantFeatureAccess: async () => ({ success: true }) }))
jest.mock('@/lib/security/rateLimiter', () => ({ rateLimit: async () => ({ allowed: true }) }))
jest.mock('@/lib/promptEngine', () => ({ generateSmartContent: jest.fn() }))
jest.mock('@/lib/attendancePostResponse', () => ({ afterAttendanceResponse: jest.fn() }))
jest.mock('@/lib/queryCache', () => ({ __esModule: true, default: { clearPattern: jest.fn() } }))
jest.mock('@/lib/cache', () => ({ buildCachePattern: jest.fn(), clearCachePattern: jest.fn() }))
jest.mock('@/lib/activityLogger', () => ({ logActivity: jest.fn() }))
jest.mock('@/lib/mailer', () => ({ sendEmail: jest.fn() }))
// Keep the enforcement path covered while production enforcement is paused.
jest.mock('@/lib/services/watchdogStatus.server', () => ({ ...jest.requireActual('@/lib/services/watchdogStatus.server'), WATCHDOG_ENFORCED: true }))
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

test('table reads admin-only current rules, including on-leave employees and assignment resets', async () => {
  const ids = [employeeId]
  expect((await send(review, user, { action: 'statuses', ids })).status).toBe(403)
  expect((await rule('statuses', { ids: ['invalid'] })).success).toBe(false)
  await db.mutate('employees', employeeId, e => ({ ...e, status: 'on_leave' }))
  const { rows } = await rule('pending')
  expect(rows).toHaveLength(1)
  await setRule('required')
  expect((await rule('statuses', { ids })).rules[0].decision).toBe('required')
  await db.mutate('employees', employeeId, e => ({ ...e, designation: 'Manager' }))
  expect((await rule('statuses', { ids })).rules[0].decision).toBe('unreviewed')
})

test('bulk seed caches unique titles, not decisions, and skips existing exceptions', async () => {
  const second = 'c'.repeat(24), third = 'd'.repeat(24)
  await db.create('employees', { ...employee, _id: second, userId: 'xyz', status: 'probation' })
  await db.create('employees', { ...employee, _id: third, designation: 'Field worker', userId: 'abc2' })
  generateSmartContent.mockResolvedValueOnce('["desk","non-desk"]')
  const result = await rule('seed')
  expect(result.rows.map(r => r.suggestion)).toEqual(['desk', 'desk', 'non-desk'])
  expect(JSON.parse(generateSmartContent.mock.calls[0][0])).toEqual(['Graphic designer', 'Field worker'])
  expect((await rule('seed')).rows).toEqual(result.rows)
  expect(generateSmartContent).toHaveBeenCalledTimes(1)
  expect(await db.count('desktopclockreviews')).toBe(0)
  await setRule('exception')
  const items = result.rows.map((row, i) => ({ ...row, decision: ['required', 'not-required', 'exception'][i] }))
  const { saved, failed } = await rule('approve', { items })
  expect(saved.sort()).toEqual([second, third])
  expect(failed).toEqual([employeeId])
  expect((await rule('pending')).rows).toEqual([])
  expect((await db.get('desktopclockreviews', second)).decision).toBe('not-required')
  expect((await rule('read')).review.decision).toBe('exception')
  expect((await rule('seed')).rows).toEqual([])
  expect(generateSmartContent).toHaveBeenCalledTimes(1)
})

test('bulk review is admin only; malformed AI results retry and stale roles cannot be confirmed', async () => {
  for (const action of ['pending', 'seed', 'approve']) expect((await send(review, user, { action })).status).toBe(403)
  generateSmartContent.mockResolvedValueOnce('["required"]').mockResolvedValueOnce('["desk"]')
  expect(await rule('seed')).toMatchObject({ unavailable: true, rows: [{ suggestion: null }] })
  const { rows } = await rule('seed')
  const item = { ...rows[0], decision: 'required' }
  expect((await rule('approve', { items: [item, item] })).success).toBe(false)
  await db.mutate('designations', designation, d => ({ ...d, title: 'Field worker' }))
  expect(await rule('approve', { items: [item] })).toMatchObject({ saved: [], failed: [employeeId] })
  expect(await db.count('desktopclockreviews')).toBe(0)
})

test('a single seed pass handles multiple cursors, skips inactive records and reuses tags', async () => {
  for (let i = 1; i <= 42; i++) {
    await db.create('employees', { ...employee, _id: i.toString(16).padStart(24, '0'), status: i === 42 ? 'inactive' : 'active' })
  }
  generateSmartContent.mockResolvedValueOnce('["desk"]')
  const first = await rule('seed')
  const second = await rule('seed', { cursor: first.nextCursor })
  expect(first.rows.length).toBe(40)
  expect(second.rows.length).toBe(2)
  expect(second.nextCursor).toBeNull()
  expect(generateSmartContent).toHaveBeenCalledTimes(1)
})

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
  await pulse({ ...heartbeat, sessionId: randomUUID(), platform: 'darwin' })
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
  expect((await clock('desktop', 'clock-in', 'Talio/6 Electron/36')).status).toBe(403)
})

describe('Windows Watchdog', () => {
  const windows = { ...heartbeat, platform: 'win32' }
  const native = { ...user, sessionClient: 'desktop', sessionRecordId: 'native' }
  const desktopClock = () => send(punch, native, { employeeId, type: 'clock-in', latitude: 0, longitude: 0, accuracy: 10,
    locationSource: 'gps', workerReady: true }, 'Talio/6 Electron/36')
  const status = async (action = 'status') => (await send(setup, native, { action }, 'Talio/6 Electron/36')).json()
  const report = (state, credential, version = '1.1.0') => signal(new Request('https://fictional.invalid/api/attendance/watchdog/pulse', {
    method: 'POST', headers: { authorization: 'Watchdog ' + credential, 'X-Talio-Watchdog': version }, body: state,
  }))
  const priorSecret = process.env.JWT_SECRET
  let secret
  beforeEach(async () => {
    process.env.JWT_SECRET = 'fictional-worker-test'
    getFirestoreTenantDatabase.mockResolvedValue(db)
    await db.create('users', { ...user, isActive: true })
    await setRule('required')
    await pulse(windows)
  })
  afterEach(() => {
    if (priorSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = priorSecret
  })
  async function pair() {
    const { code } = await status('pair')
    const result = await (await report('pair', code)).text()
    expect(result).toMatch(/^paired:/)
    secret = result.slice(7)
    expect((await report('pair', code)).status).toBe(401)
    expect(await status()).toMatchObject({ ready: false, paired: true, upgrade: false })
    expect(await (await report('running', secret)).text()).toBe('ok')
  }
  test('a saved pairing comes back after a reboot and same-login renewal, but not a credential reset', async () => {
    await pair()
    await db.mutate('usersessions', 'native', s => ({ ...s, expiresAt: new Date(Date.now() + 3 * 86400000) }))
    jest.advanceTimersByTime(86400001)
    expect(await status()).toMatchObject({ ready: false, paired: true, desktop: false })
    await pulse(windows)
    expect(await status()).toMatchObject({ ready: false, paired: true, desktop: true })
    expect((await report('running', secret)).status).toBe(200)
    expect((await status()).ready).toBe(true)
    expect(await db.count('desktopincidents')).toBe(0)
    await db.mutate('users', user._id, u => ({ ...u, authVersion: 1 }))
    expect((await report('running', secret)).status).toBe(401)
  })
  test('an expired native login cannot be restored with the saved pairing', async () => {
    await pair()
    jest.advanceTimersByTime(86400001)
    expect((await report('running', secret)).status).toBe(401)
  })
  test('a memory-only helper prompts for an upgrade; a new pairing invalidates the old grant', async () => {
    const { code } = await status('pair')
    const old = (await (await report('pair', code, '')).text()).slice(7)
    expect((await report('running', old, '')).status).toBe(200)
    expect(await status()).toMatchObject({ ready: false, upgrade: true, download: '/downloads/watchdog-1.1.0/Talio-Watchdog-Setup.exe' })
    expect((await desktopClock()).status).toBe(403)
    await pair()
    expect((await report('running', old, '')).status).toBe(401)
    expect((await status()).ready).toBe(true)
  })
  test('invalid, expired, stale and revoked pairings cannot authorize clock-in', async () => {
    const { code } = await status('pair')
    expect((await report('pair', 'a' + code)).status).toBe(401)
    expect(getFirestoreTenantDatabase).not.toHaveBeenCalled()
    jest.advanceTimersByTime(300000)
    expect((await report('pair', code)).status).toBe(401)
    await pulse(windows)
    await pair()
    jest.advanceTimersByTime(65000)
    expect((await desktopClock()).status).toBe(403)
    await db.mutate('usersessions', 'native', login => ({ ...login, isActive: false }))
    expect((await report('running', secret)).status).toBe(401)
  })
  test.each(['quit', 'suspend', 'maintenance', 'silent'])('%s does not authorize relaunch', async action => {
    await pair()
    expect((await clock()).status).toBe(200)
    jest.advanceTimersByTime(1000)
    const { attendanceId } = await (await pulse(windows)).json()
    if (action !== 'silent') await pulse({ ...windows, attendanceId, action })
    else jest.advanceTimersByTime(95000)
    expect(await (await report('closed', secret)).text()).toBe('ok')
    const shift = (await db.list('attendances')).records[0]
    if (action === 'quit') {
      expect(shift.autoCheckoutReason).toBe('desktop_quit')
      expect((await db.get('desktopworkers', 'native')).lastClosure.confirmedQuit).toBe(true)
    } else expect(shift.checkOut).toBeFalsy()
  })
  test('a second live Mac prevents automatic clock-out', async () => {
    await pair()
    expect((await clock()).status).toBe(200)
    jest.advanceTimersByTime(1000)
    await pulse(windows)
    await pulse({ ...heartbeat, sessionId: randomUUID() })
    await report('running', secret)
    expect(await (await report('closed', secret)).text()).toBe('reopen')
    expect((await db.list('attendances')).records[0].checkOut).toBeFalsy()
  })
  test('Windows and phone gates, replay, retry, and verified independent close', async () => {
    expect(await status()).toMatchObject({ ready: false, enforced: true, desktop: true })
    expect((await desktopClock()).status).toBe(403)
    expect(await (await clock()).json()).toMatchObject({ reason: 'watchdog_required' })
    expect(await db.count('attendances')).toBe(0)
    await pair()
    expect((await status()).ready).toBe(true)
    expect((await desktopClock()).status).toBe(200)
    jest.advanceTimersByTime(1000)
    await pulse(windows)
    expect(await (await report('running', secret)).text()).toBe('ok')
    jest.advanceTimersByTime(3000)
    expect(await (await report('closed', secret)).text()).toBe('reopen')
    expect(await (await report('closed', secret)).text()).toBe('ok')
    expect((await db.list('attendances')).records[0].autoCheckoutReason).toBe('desktop_inactive')
    expect(await db.count('desktopincidents')).toBe(1)
  })
})
