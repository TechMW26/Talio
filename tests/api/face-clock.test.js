import { memoryMongoDriver } from '../helpers/mongoDriver'
import { createMongoDatabase } from '@/lib/platform/mongoStore.server'
import { ATTENDANCE_DATABASE_OPTIONS } from '@/lib/platform/firestoreAttendance.server'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { saveAttendancePunch } from '@/lib/platform/firestoreAttendancePunch.server'
import { kiosk } from '@/lib/faceClock/kiosk.server'
import { hash, manage, profiles } from '@/lib/faceClock/profiles.server'
import { checkEnrollment, identify, readScan } from '@/lib/faceClock/recognition.server'
import { track } from '@/lib/faceClock/vision'
import { PUT } from '@/app/api/attendance/route'
import { saveCompany } from '@/lib/companies.server'
import { sendEmail } from '@/lib/mailer'
import { afterAttendanceResponse } from '@/lib/attendancePostResponse'
import { faceRequest, submitClockAction } from '@/lib/client/faceClock'

jest.mock('@/lib/mediaStorage', () => ({}))
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/attendancePostResponse', () => ({ afterAttendanceResponse: jest.fn(), enrichAttendanceAddress: jest.fn() }))
jest.mock('@/lib/queryCache', () => ({ __esModule: true, default: { clearPattern: jest.fn() } }))
jest.mock('@/lib/cache', () => ({ buildCachePattern: jest.fn(), clearCachePattern: jest.fn() }))
jest.mock('@/lib/activityLogger', () => ({ logActivity: jest.fn() }))
jest.mock('@/lib/mailer', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/pushNotification', () => ({ sendPushToUser: jest.fn() }))
jest.mock('@/lib/realtimeEvents', () => ({ emitAttendanceUpdate: jest.fn(), emitRealtimeEvent: jest.fn(), REALTIME_EVENTS: {} }))
jest.mock('@/lib/roleNews', () => ({}))
jest.mock('@/lib/productivityMosaic', () => ({ createDailyMosaicOnCheckout: async () => ({ created: false }) }))

jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/tenantContext', () => ({
  getTenantBySlug: async slug => slug === 'studio' ? { databaseName: 'talio_company_studio', name: 'Studio', slug } : null,
  checkServiceStatus: async () => ({ active: true }),
}))
jest.mock('@/lib/companyFeatures.server', () => ({ checkTenantFeatureAccess: async () => ({ success: true }) }))
jest.mock('@/lib/security/rateLimiter', () => ({ rateLimit: async () => ({ allowed: true }) }))
jest.mock('@/lib/faceClock/recognition.server', () => ({ ...jest.requireActual('@/lib/faceClock/recognition.server'), prepareRecognition: jest.fn(async () => {}), readScan: jest.fn() }))

const tenant = { databaseName: 'talio_company_studio', companySlug: 'studio' }
const employeeId = '6957b35cbf0b9ea49ca507a3'
const user = { _id: '6957b35cbf0b9ea49ca507a4', employeeId, role: 'employee', isActive: true }
const frames = ['frame1', 'frame2', 'frame3']
const gps = { latitude: 23, longitude: 75, accuracy: 10 }
const date = new Date('2026-12-24T00:00:00Z')
const oldKey = process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY
let database, admin, actor, cookie, now

function request(body) {
  const req = new Request('https://app.talio.in/api/attendance', { method: 'PUT',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: 'studio', ...body }) })
  req.cookies = { get: () => cookie && { value: cookie } }
  return req
}
async function setup(improve = false) {
  const { code } = await manage(admin, { action: 'issue' })
  const result = await kiosk(request({ action: 'pair', code }))
  cookie = result.cookies.get('talio_clock_studio').value
  await manage(actor, { action: 'enroll', consent: true, frames, improve })
  return code
}
async function begin(type = 'clock-in') {
  const result = await kiosk(request({ action: 'begin', type, digest: hash(frames[0]) }))
  return (await result.json()).id
}
async function punch(req, auth, data) {
  expect(auth.user.employeeId).toBe(employeeId)
  expect(data.employeeId).toBe(employeeId)
  const changes = data.type === 'clock-in' ? { checkIn: date } : { checkOut: new Date(+date + 3600000) }
  const saved = await saveAttendancePunch(database, { employeeId, date, type: data.type, changes, timezone: 'UTC', verify: auth.verify })
  return Response.json({ success: true, data: { ...saved, privateDetail: 'hidden' } })
}
beforeEach(async () => {
  afterAttendanceResponse.mockClear()
  sendEmail.mockClear()
  process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = 'test-only'
  now = +date
  jest.spyOn(Date, 'now').mockImplementation(() => now)
  cookie = null
  database = createMongoDatabase({ ...memoryMongoDriver(), dataset: 'test-clock', databaseName: tenant.databaseName, ...ATTENDANCE_DATABASE_OPTIONS })
  getFirestoreTenantDatabase.mockResolvedValue(database)
  actor = { database, tenant, user }
  admin = { database, tenant, user: { role: 'admin', _id: 'admin' } }
  await database.create('employees', { _id: employeeId, status: 'active' })
  await database.create('users', user)
  readScan.mockResolvedValue([[1,0], [1,0], [1,0]])
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
  if (oldKey === undefined) delete process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY
  else process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = oldKey
})

test('saving Work Locations with a break list updates the preview and retains working hours', async () => {
  const company = await saveCompany(database, admin.user, { name: 'Clock', code: 'CLK' })
  const geofence = { enabled: true, strictMode: true }
  const breakTimings = [{ name: 'Lunch', startTime: '13:00', endTime: '13:30', isActive: true }]
  const saved = await saveCompany(database, admin.user, { geofence, breakTimings }, company._id)
  expect(saved).toMatchObject({ geofence, breakTimings, workingHours: company.workingHours })
  const preview = await manage(admin, { action: 'overview' })
  expect(preview.workplaces[0]).toMatchObject({ name: 'Clock', start: '09:00', mode: 'Strict' })
  await expect(saveCompany(database, admin.user, { breakTimings: [null] }, company._id)).rejects.toThrow('Invalid break timings')
})

async function configureWorkplaces() {
  await database.create('companysettings', { _id: 'base', timezone: 'UTC', checkOutTime: '17:30',
    workingDays: ['thursday'], geofence: { enabled: true, strictMode: true } })
  await database.create('companies', { _id: 'east', name: 'East', timezone: 'Asia/Tokyo',
    workingHours: { checkInTime: '09:00', lateThresholdMinutes: 0 } })
  await database.create('geofencelocations', { _id: 'eastSite', name: 'Annex', scope: 'company', company: 'east',
    isActive: true, center: gps, radius: 120, allowedEmployees: [employeeId] })
}

async function scan(type, position = gps) {
  const id = await begin(type)
  jest.advanceTimersByTime(3100)
  return (await PUT(request({ action: 'finish', id, frames, ...position, company: 'west', timezone: 'UTC' }))).json()
}

const decide = async (token, action = 'confirm') => (await PUT(request({ action, token }))).json()

async function openShift() {
  jest.useFakeTimers({ now: +date + 5 * 60000 })
  await configureWorkplaces()
  await database.mutate('employees', employeeId, e => ({ ...e, firstName: 'Sam', lastName: 'Sample', company: 'east' }))
  await setup()
  expect(await scan('auto')).toMatchObject({ type: 'clock-in', checkOut: null })
  expect(readScan).toHaveBeenCalledWith(frames, 'kiosk')
}

test('auto mode rejects rapid re-entry and saves an early clock-out only on acceptance', async () => {
  await openShift()
  expect((await scan('auto')).message).toBe('Already clocked in today')
  jest.advanceTimersByTime(3600000)
  const { confirmation } = await scan('auto')
  expect(confirmation).toMatchObject({ name: 'Sam Sample', checkIn: '2026-12-24T00:05:03.100Z',
    timezone: 'Asia/Tokyo', workedMinutes: 60, scheduledEnd: '2026-12-24T08:30:00.000Z' })
  expect(confirmation.stamp).toBeUndefined()
  expect((await database.list('attendances', {})).records[0].checkOut).toBeFalsy()
  jest.advanceTimersByTime(5000)
  expect(await decide(confirmation.token)).toMatchObject({ type: 'clock-out', checkOut: confirmation.checkOut })
  expect((await decide(confirmation.token)).message).toMatch(/expired/)
  expect((await scan('auto')).message).toBe('Already clocked out today')
  expect(await database.count('attendances')).toBe(1)
})

test('dropped clock-in and early confirmation replies recover via read-only receipts, without repeating a punch', async () => {
  jest.useFakeTimers({ now: +date + 5 * 60000 })
  await configureWorkplaces()
  await database.mutate('employees', employeeId, e => ({ ...e, company: 'east' }))
  await setup()
  const actions = []
  const signal = new AbortController().signal
  jest.spyOn(global, 'fetch').mockImplementation(async (_, options) => {
    const data = JSON.parse(options.body)
    actions.push(data.action)
    const response = await PUT(request(data))
    if (data.action === 'receipt') return response
    throw new TypeError('Reply lost')
  })
  const id = await begin('auto')
  jest.advanceTimersByTime(3100)
  const saved = await submitClockAction({ action: 'finish', frames, id, ...gps }, 'studio', signal, id)
  expect(saved).toEqual({ type: 'clock-in', checkIn: new Date().toISOString(), checkOut: null })
  const lookup = async id => (await PUT(request({ action: 'receipt', id }))).json()
  expect(await lookup('other')).toEqual({ receipt: null })
  const original = cookie
  const { code } = await manage(admin, { action: 'issue' })
  cookie = (await kiosk(request({ action: 'pair', code }))).cookies.get('talio_clock_studio').value
  expect(await lookup(id)).toEqual({ receipt: null })
  cookie = original
  jest.advanceTimersByTime(91000)
  expect(await lookup(id)).toEqual({ receipt: null })
  const next = await begin('auto')
  jest.advanceTimersByTime(3100)
  const { confirmation } = await (await PUT(request({ action: 'finish', id: next, frames, ...gps }))).json()
  expect(await lookup(next)).toEqual({ receipt: null })
  const result = await submitClockAction({ action: 'confirm', token: confirmation.token }, 'studio', signal, next)
  expect(result).toEqual({ ...saved, type: 'clock-out', checkOut: confirmation.checkOut })
  expect(actions).toEqual(['finish', 'receipt', 'confirm', 'receipt'])
  expect(await database.count('attendances')).toBe(1)
})

test('early preview is not a success receipt and only the original paired device may approve it', async () => {
  await openShift()
  jest.advanceTimersByTime(3600000)
  const id = await begin('auto')
  jest.advanceTimersByTime(3100)
  const response = await PUT(request({ action: 'finish', id, frames, ...gps }))
  expect(response.status).toBe(409)
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(response)
  const { confirmation } = await faceRequest({ action: 'finish' }, 'studio')
  const original = cookie
  const { code } = await manage(admin, { action: 'issue' })
  const pair = await kiosk(request({ action: 'pair', code }))
  cookie = pair.cookies.get('talio_clock_studio').value
  expect((await decide(confirmation.token)).message).toMatch(/expired/)
  cookie = original
  await database.mutate('users', user._id, u => ({ ...u, isActive: false }))
  expect((await decide(confirmation.token)).type).toBeUndefined()
  expect((await database.list('attendances', {})).records[0].checkOut).toBeFalsy()
})

test('cancel, expiry, another scan and changed hours leave the shift open', async () => {
  await openShift()
  jest.advanceTimersByTime(3600000)
  const first = (await scan('clock-out')).confirmation
  expect(await decide(first.token, 'cancel')).toEqual({ cancelled: true })
  expect((await decide(first.token)).message).toMatch(/expired/)
  const expired = (await scan('auto')).confirmation
  jest.advanceTimersByTime(30001)
  expect((await decide(expired.token)).message).toMatch(/expired/)
  const older = (await scan('auto')).confirmation
  const newer = (await scan('auto')).confirmation
  expect((await decide(older.token)).message).toMatch(/expired/)
  await database.mutate('companies', 'east', c => ({ ...c, workingHours: { ...c.workingHours, checkOutTime: '16:00' } }))
  expect((await decide(newer.token)).message).toMatch(/not confirmed/)
  expect((await database.list('attendances', {})).records[0].checkOut).toBeFalsy()
})

async function flushFollowUps() {
  const tasks = afterAttendanceResponse.mock.calls.slice()
  afterAttendanceResponse.mockClear()
  for (const [task] of tasks) await task()
}

test.each(['employee', 'login'])('face receipts go once to the %s address, never on preview, cancellation or replay', async source => {
  const to = source + '@example.invalid'
  await database.mutate('users', user._id, u => ({ ...u, email: 'login@example.invalid' }))
  if (source === 'employee') await database.mutate('employees', employeeId, e => ({ ...e, email: to }))
  await openShift()
  await flushFollowUps()
  expect(sendEmail).toHaveBeenCalledWith({ to, subject: 'Clock-in recorded', text: expect.stringContaining('Talio Face Clock') })
  jest.advanceTimersByTime(3600000)
  await decide((await scan('auto')).confirmation.token, 'cancel')
  const { confirmation } = await scan('auto')
  await flushFollowUps()
  expect(sendEmail).toHaveBeenCalledTimes(1)
  await decide(confirmation.token)
  await decide(confirmation.token)
  await flushFollowUps()
  expect(sendEmail).toHaveBeenCalledTimes(2)
  expect(sendEmail).toHaveBeenLastCalledWith({ to, subject: 'Clock-out recorded', text: expect.stringContaining('Talio Face Clock') })
})

test('face clock respects the organisation email opt-out', async () => {
  await database.mutate('employees', employeeId, e => ({ ...e, email: 'sample@example.invalid' }))
  await openShift()
  await database.mutate('companysettings', 'base', s => ({ ...s, notifications: { emailNotifications: false } }))
  jest.advanceTimersByTime(9 * 3600000)
  expect((await scan('auto')).type).toBe('clock-out')
  await flushFollowUps()
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sendEmail.mock.calls[0][0].subject).toBe('Clock-in recorded')
})

test('one second before scheduled end requires confirmation, exact end does not', async () => {
  await openShift()
  const end = +date + 8.5 * 3600000
  jest.setSystemTime(end - 4100)
  expect((await scan('auto')).confirmation).toBeDefined()
  jest.setSystemTime(end - 3100)
  expect((await scan('auto')).type).toBe('clock-out')
})

test('all frames need an enrollment match strictly above 0.60', () => {
  const profile = { vectors: [[1, 0]] }
  const sample = score => [score, Math.sqrt(1 - score * score)]
  for (const score of [0.59, 0.60]) {
    expect(() => identify([[1, 0], sample(score), [1, 0]], [profile])).toThrow()
  }
  expect(identify(Array(3).fill(sample(0.61)), [profile]).winner).toBe(profile)
})

test('onboarding follows the account and current profile across roles, deletion and disabling', async () => {
  const status = (account = user) => manage({ ...actor, user: account }, { action: 'onboarding' })
  expect(await status()).toEqual({ required: false })
  await manage(admin, { action: 'issue' })
  for (const role of ['employee', 'admin', 'manager', 'hr', 'owner', 'custom']) {
    expect(await status({ ...user, role })).toEqual({ required: true, faceDataStatus: 'incomplete' })
  }
  expect(await status(admin.user)).toEqual({ required: false })
  await manage(actor, { action: 'enroll', consent: true, frames })
  expect(await status()).toEqual({ required: false, faceDataStatus: 'complete' })
  expect(await status({ ...user, _id: 'different' })).toEqual({ required: false, faceDataStatus: 'incomplete' })
  await manage(actor, { action: 'remove' })
  expect((await status()).required).toBe(true)
  await database.mutate('employees', employeeId, e => ({ ...e, status: 'inactive' }))
  expect((await status()).required).toBe(false)
})

test('admin preview uses the same company overrides, defaults and site scopes without roster data', async () => {
  await configureWorkplaces()
  await database.create('companies', { _id: 'west', name: 'West' })
  await database.create('geofencelocations', { _id: 'shared', scope: 'organisation', name: 'HQ', isActive: true })
  await expect(manage(actor, { action: 'overview' })).rejects.toMatchObject({ status: 403 })
  const overview = await manage(admin, { action: 'overview' })
  expect(overview.assignmentRequired).toBe(true)
  const east = overview.workplaces.find(row => row.name === 'East')
  expect(east).toMatchObject({ start: '09:00', end: '17:30', timezone: 'Asia/Tokyo', grace: 0, workingDays: ['thursday'], mode: 'Strict' })
  expect(east.sites).toHaveLength(2)
  expect(overview.workplaces.find(row => row.name === 'West').sites).toEqual([expect.objectContaining({ name: 'HQ' })])
  expect(JSON.stringify(overview)).not.toContain(employeeId)
})

test('one station fix supports both punches without coordinates on face requests and respects assigned sites', async () => {
  jest.useFakeTimers({ now: +date + 5 * 60000 })
  await configureWorkplaces()
  await setup()
  const status = await (await kiosk(request({ action: 'status' }))).json()
  expect(status.shifts).toEqual([{ start: '09:00', timezone: 'Asia/Tokyo', days: ['thursday'] }])
  expect((await scan('auto', { station: null })).type).toBeUndefined()
  const { station } = await (await kiosk(request({ action: 'locate', ...gps }))).json()
  expect((await scan('auto', { station: 'wrong' })).type).toBeUndefined()
  expect(await database.count('attendances')).toBe(0)
  expect(await scan('auto', { station })).toMatchObject({ type: 'clock-in', clock: { site: 'Annex' } })
  jest.advanceTimersByTime(3600000)
  const { confirmation } = await scan('auto', { station })
  expect(await decide(confirmation.token)).toMatchObject({ type: 'clock-out', clock: { site: 'Annex' } })
  const { location } = (await database.list('attendances', {})).records[0]
  expect(+new Date(location.checkIn.stationLocatedAt)).toBe(+new Date(location.checkOut.stationLocatedAt))
})

test('one clock matches the employee, enforces both sites and reads updated hours at clock-out', async () => {
  jest.useFakeTimers({ now: +date + 5 * 60000 })
  await configureWorkplaces()
  await database.create('companies', { _id: 'west', name: 'West' })
  const west = { ...gps, latitude: 24 }
  await database.create('geofencelocations', { _id: 'westSite', name: 'West HQ', isActive: true, company: 'west', center: west })
  await setup()
  expect((await scan('clock-in')).message).toMatch(/assignment/)
  await database.mutate('employees', employeeId, e => ({ ...e, company: 'east' }))
  expect((await scan('clock-in', west)).message).toMatch(/outside/)
  expect(await database.count('attendances')).toBe(0)
  const result = await scan('clock-in')
  expect(result).toMatchObject({ clock: { company: 'East', timezone: 'Asia/Tokyo', start: '09:00', end: '17:30', site: 'Annex' } })
  expect((await database.list('attendances', {})).records[0]).toMatchObject({ company: 'east', checkInStatus: 'late' })
  await database.mutate('companies', 'east', c => ({ ...c, workingHours: { ...c.workingHours, checkOutTime: '16:00' } }))
  jest.advanceTimersByTime(8 * 3600000)
  expect((await scan('clock-out', west)).message).toMatch(/outside/)
  expect((await scan('clock-out')).clock).toMatchObject({ end: '16:00', site: 'Annex' })
  expect((await database.list('attendances', {})).records[0].checkOutStatus).toBe('on-time')
})

test('company-local working days and department restrictions apply before either punch is written', async () => {
  // Thursday UTC, Wednesday evening in California.
  jest.useFakeTimers({ now: +date })
  await configureWorkplaces()
  await database.create('companies', { _id: 'west', name: 'West', timezone: 'America/Los_Angeles' })
  await database.mutate('employees', employeeId, e => ({ ...e, company: 'west' }))
  await database.create('geofencelocations', { _id: 'westSite', name: 'Lab', isActive: true,
    center: gps, company: 'west', allowedDepartments: ['engineering'] })
  await setup()
  expect((await scan('clock-in')).message).toMatch(/not a working day/)
  await database.mutate('companies', 'west', c => ({ ...c, workingHours: { workingDays: [3] } }))
  expect((await scan('clock-in')).message).toMatch(/assign a work location/)
  expect(await database.count('attendances')).toBe(0)
  await database.create('departments', { _id: 'engineering', name: 'Engineering' })
  await database.mutate('employees', employeeId, e => ({ ...e, department: 'engineering' }))
  expect((await scan('clock-in')).clock).toMatchObject({ company: 'West', site: 'Lab', timezone: 'America/Los_Angeles' })
})

test('warning-only geofences do not identify a nearby site as the verified location', async () => {
  jest.useFakeTimers({ now: +date })
  await configureWorkplaces()
  await database.mutate('companies', 'east', c => ({ ...c, geofence: { strictMode: false } }))
  await setup()
  const receipt = await scan('clock-in', { ...gps, longitude: 77 })
  expect(receipt.clock.site).toBeNull()
  const record = (await database.list('attendances', {})).records[0]
  expect(record.location.checkIn.geofenceLocationName).toBeNull()
  expect(record.locationWarning).toMatch(/outside/)
})

test('sole company fallback uses its site and timezone, but a broken link never falls back', async () => {
  jest.useFakeTimers({ now: +date })
  await configureWorkplaces()
  await setup()
  expect((await (await kiosk(request({ action: 'status' }))).json()).timezone).toBe('Asia/Tokyo')
  await database.mutate('employees', employeeId, e => ({ ...e, company: 'deleted' }))
  expect((await scan('clock-in')).message).toMatch(/assignment/)
  await database.mutate('employees', employeeId, e => ({ ...e, company: null }))
  expect((await scan('clock-in')).clock).toMatchObject({ company: 'East', site: 'Annex' })
})

test('a single continuous face is required; gaps, motion jumps or another person reset the hold', () => {
  const face = { x: 180, y: 140, w: 240, h: 320, points: [[250,280],[360,280]], score: 0.95 }
  let state = null
  for (let n = 0; n <= 3000; n += 200) state = track(state, [face], n)
  expect(state.last - state.start).toBe(3000)
  expect(track(state, [], 3100)).toBeNull()
  expect(track(state, [face, face], 3100)).toBeNull()
  expect(track(state, [face], 4000).start).toBe(4000)
  expect(track(state, [{ ...face, x: 295 }], 3200).start).toBe(3200)
})

test('enrollment blocks a face the kiosk could match, not a look-alike colleague', () => {
  const profile = { vectors: [[1, 0]] }
  const sample = score => [score, Math.sqrt(1 - score * score)]
  for (const score of [0.43, 0.51, 0.59]) expect(() => checkEnrollment([sample(score)], [profile])).not.toThrow()
  for (const score of [0.60, 0.61, 0.9]) expect(() => checkEnrollment([[1, 0], sample(score)], [profile])).toThrow('Enrollment requires review')
  expect(() => checkEnrollment([[1, 0]], [])).not.toThrow()
})

test('unknown, ambiguous and inconsistent faces fail closed', () => {
  const a = { vectors: [[1,0]] }, b = { vectors: [[0,1]] }
  expect(() => identify([[1,0]], [])).toThrow()
  expect(() => identify([[1,0]], [b])).toThrow()
  expect(() => identify([[0.7,0.7]], [a,b])).toThrow()
  expect(() => identify([[1,0],[0,1]], [a,b])).toThrow()
})

test('the URL alone cannot punch, codes are single-use and revocation disables a paired device', async () => {
  await expect(manage(actor, { action: 'issue' })).rejects.toMatchObject({ status: 403 })
  await expect(begin()).rejects.toMatchObject({ status: 401 })
  const code = await setup()
  await expect(kiosk(request({ action: 'pair', code }))).rejects.toMatchObject({ status: 401 })
  await expect(kiosk(request({ action: 'status', slug: 'other' }))).rejects.toMatchObject({ status: 401 })
  await manage(admin, { action: 'disable' })
  await expect(begin()).rejects.toMatchObject({ status: 401 })
})

test('server enforces three seconds, binds the first frame, action and employee, and rejects replay', async () => {
  await setup(true)
  const id = await begin()
  const input = { action: 'finish', id, frames, ...gps, type: 'manual', employeeId: 'someone-else' }
  now += 2999
  await expect(kiosk(request(input), punch)).rejects.toMatchObject({ status: 409 })
  now++
  await expect(kiosk(request({ ...input, frames: ['changed'] }), punch)).rejects.toMatchObject({ status: 409 })
  await expect(kiosk(request({ ...input, accuracy: null }), punch)).rejects.toMatchObject({ status: 400 })
  const receipt = await (await kiosk(request(input), punch)).json()
  expect(receipt).toEqual({ type: 'clock-in', checkIn: date.toISOString(), checkOut: null, position: gps })
  await expect(kiosk(request(input), punch)).rejects.toMatchObject({ status: 409 })
  const second = await begin('clock-out')
  now += 3000
  expect((await (await kiosk(request({ ...input, id: second }), punch)).json()).checkOut).toBeTruthy()
  expect(await database.count('attendances')).toBe(1)
  expect((await profiles(database, tenant.databaseName))[0].vectors).toHaveLength(4)
})

test('a stale code or challenge cannot be used, and sustained enrollment consent is required', async () => {
  const { code } = await manage(admin, { action: 'issue' })
  now += 300001
  await expect(kiosk(request({ action: 'pair', code }))).rejects.toMatchObject({ status: 401 })
  await setup()
  const id = await begin()
  now += 15001
  await expect(kiosk(request({ action: 'finish', frames, id, ...gps }), punch)).rejects.toMatchObject({ status: 409 })
  expect(await database.count('attendances')).toBe(0)
})

test('samples are not appended without separate permission and disabled accounts cannot punch', async () => {
  await setup()
  const id = await begin()
  now += 3000
  await kiosk(request({ action: 'finish', frames, id, ...gps }), punch)
  expect((await profiles(database, tenant.databaseName))[0].vectors).toHaveLength(3)
  const next = await begin('clock-out')
  now += 3000
  await database.mutate('users', user._id, current => ({ ...current, isActive: false }))
  await expect(kiosk(request({ action: 'finish', frames, id: next, ...gps }), punch)).rejects.toMatchObject({ status: 403 })
})

test('consent, encrypted templates, no adaptive samples by default, removal during a scan', async () => {
  await expect(manage(actor, { action: 'enroll', frames })).rejects.toMatchObject({ status: 403 })
  await setup()
  const profile = await database.get('faceprofiles', employeeId)
  expect(profile.template).not.toContain('vectors')
  expect(profile.improve).toBe(false)
  const id = await begin()
  now += 3100
  await expect(kiosk(request({ action: 'finish', frames, id, ...gps }), async (...args) => {
    await manage(actor, { action: 'remove' })
    return punch(...args)
  })).rejects.toMatchObject({ status: 403 })
  expect(await database.count('attendances')).toBe(0)
  expect(await database.count('faceprofiles')).toBe(0)
})
