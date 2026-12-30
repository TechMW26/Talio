import { randomUUID } from 'node:crypto'
import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { POST } from '@/app/api/attendance/desktop-session/route'
import { GET } from '@/app/api/cron/desktop-watchdog/route'
import { getAuthAndDatabase } from '@/lib/auth'
import { HRMS_MODULE_KEYS } from '@/lib/hrms/moduleRegistry'
import { sendEmail } from '@/lib/mailer'
import { recordSenderLimit } from '@/lib/services/smtpCooldown.server'
import { enqueueBackgroundJob } from '@/lib/platform/firestoreBackgroundJobs.server'
import { getActiveCompanies } from '@/lib/platform/firestoreSuperadmin.server'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { expireDesktopSession, recordDesktopEvent, WATCHDOG_STORE } from '@/lib/services/desktopWatchdog.server'
import { runDesktopWatchdog } from '@/lib/services/desktopAlerts.server'
import { desktopReminder } from '@/lib/services/desktopAvailability.server'
import { POST as presence } from '@/app/api/user/heartbeat/route'
import { emitAttendanceUpdate } from '@/lib/realtimeEvents'
import { createDesktopSession } from '../../desktop-app/src/desktopSession'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/realtimeEvents', () => ({ emitAttendanceUpdate: jest.fn() }))
jest.mock('@/lib/mailer', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/platform/firestoreBackgroundJobs.server', () => ({ enqueueBackgroundJob: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/platform/firestoreSuperadmin.server', () => ({ getActiveCompanies: jest.fn(), getSuperadminStore: jest.fn() }))
jest.mock('@/lib/pushNotification', () => ({}))

const base = new Date('2026-12-18T12:00:00Z')
const at = minutes => new Date(+base + minutes * 60000)
const user = { _id: 'u', employeeId: 'e', email: 'test@example.org', isActive: true, sessionClient: 'desktop' }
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

test.each(['quit', 'offline', 'interruption', 'force_quit'])('%s: copy only company HR and the employee’s current reporting leads', async kind => {
  await db.create('companies', { _id: 'other' })
  await db.mutate('employees', 'e', row => ({
    ...row, company: 'c', department: 'd', departments: ['d', 'secondary', 'foreign'],
    assignedManager: 'manager', assignedTeamLead: 'tl', reportingManager: { _id: 'lead' }, reportsTo: 'director',
  }))
  await db.create('departments', { _id: 'd', head: 'manager', heads: ['e', 'head', 'former'] })
  await db.create('departments', { _id: 'secondary', heads: ['alternate'] })
  await db.create('departments', { _id: 'foreign', company: 'other', head: 'unrelated' })
  await db.create('teams', { _id: 'team', members: ['e'], teamLeaders: ['tl', 'team-lead', 'external'] })
  await db.create('teams', { _id: 'old-team', members: ['e'], teamLeaders: ['unrelated'], isActive: false })
  await db.create('teams', { _id: 'other-team', members: ['tl'], teamLeaders: ['unrelated'] })
  for (const id of ['manager', 'tl', 'lead', 'director', 'head', 'alternate', 'team-lead', 'former', 'unrelated', 'external', 'hr']) {
    await db.create('employees', { _id: id, company: id === 'external' ? 'other' : 'c', status: id === 'former' ? 'terminated' : 'active' })
    await db.create('users', { _id: 'user-' + id, employeeId: id, email: id + '@example.org', role: id === 'hr' ? 'hr' : 'employee', isActive: true })
  }
  for (const [id, email, overrides] of [
    ['second', 'hr2@example.org'], ['duplicate', ' TL@EXAMPLE.ORG '], ['self', 'TEST@example.org'],
    ['disabled', 'disabled@example.org', { isActive: false }], ['broken', 'a@b.com,evil@x.com'],
    ['inject', 'a@b.org\r\nBcc: evil@example.org'], ['unknown', 'unknown@example.org', { company: null }],
    ['outside', 'outside@example.org', { company: 'other' }], ['missing', 'missing@example.org', { employeeId: 'deleted' }],
  ]) await db.create('users', { _id: id, role: 'hr', company: 'c', isActive: true, email, ...overrides })
  await db.create('desktopincidents', { _id: 'test', kind, employeeId: 'e', userId: 'u', createdAt: base, retryAt: base, attempts: 0 })
  await sweep(1)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  const mail = sendEmail.mock.calls[0][0]
  expect(mail.to).toBe(user.email)
  expect(mail.html).toContain('https://app.talio.in/dashboard/attendance')
  expect(mail.subject).toMatch(/^Attendance warning: /)
  expect(mail.text).toContain(mail.subject)
  expect(mail.html).toContain('ATTENDANCE WARNING')
  expect(mail.html).toContain('What to do now')
  for (const body of [mail.text, mail.html]) {
    expect(body).toContain('Keep Talio Desktop open during your shift')
    expect(body.includes('clocked out automatically')).toBe(kind === 'quit')
  }
  expect(mail.html).not.toContain('undefined')
  expect(mail.cc.sort()).toEqual(['alternate', 'director', 'head', 'hr', 'hr2', 'lead', 'manager', 'team-lead', 'tl'].map(name => name + '@example.org').sort())
})

test('legacy employee links use the current account address, never a conflicting or embedded address', async () => {
  await db.mutate('employees', 'e', row => ({ ...row, assignedManager: 'm', assignedTeamLead: 't' }))
  await db.create('employees', { _id: 'm', userId: 'manager', email: 'old@example.org' })
  await db.create('employees', { _id: 't', userId: 'stale' })
  await db.create('users', { _id: 'manager', isActive: true, email: 'manager@example.org' })
  await db.create('users', { _id: 'stale', employeeId: 'different', email: 'stale@example.org' })
  await event(heartbeat)
  await sweep(6)
  expect(sendEmail.mock.calls[0][0].cc).toEqual(['manager@example.org'])
})

test.each([
  'admin', 'hr', 'manager', 'employee', 'department_head', 'department_manager', 'team_leader',
  'owner', 'superadmin', 'super_admin', 'custom',
])('%s: a desktop checkout without a superior goes only to the account, even with HR present', async role => {
  await db.mutate('users', 'u', row => ({ ...row, role }))
  await db.create('users', { _id: 'hr', role: 'hr', isActive: true, email: 'hr@example.org' })
  await event(heartbeat)
  await event(quit, 1)
  await sweep(2)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  const mail = sendEmail.mock.calls[0][0]
  expect(mail.to).toBe(user.email)
  expect(mail).not.toHaveProperty('cc')
  for (const body of [mail.html, mail.text]) {
    expect(body).toContain('Hi Test,')
    expect(body).toContain('clocked out automatically')
    expect(body).toContain('Windows')
    expect(body).toContain('UTC')
  }
})

test('self, stale, cross-company and invalid reporting contacts do not enable HR copies', async () => {
  await db.create('users', { _id: 'hr', role: 'hr', company: 'c', email: 'hr@example.org' })
  await db.mutate('employees', 'e', row => ({
    ...row, company: 'c', firstName: '<img src=x> & Co', assignedManager: 'e',
    reportingManager: 'stale', reportsTo: 'foreign', assignedTeamLead: 'invalid',
  }))
  for (const id of ['stale', 'foreign', 'invalid']) {
    await db.create('employees', { _id: id, company: id === 'foreign' ? 'elsewhere' : 'c' })
    await db.create('users', { _id: id, employeeId: id, isActive: id !== 'stale',
      email: id === 'invalid' ? 'invalid' : id + '@example.org' })
  }
  await db.mutate('companies', 'c', row => ({ ...row, timezone: 'Asia/Kolkata' }))
  await event(heartbeat)
  await sweep(6)
  const mail = sendEmail.mock.calls[0][0]
  expect(mail.cc).toBeUndefined()
  expect(mail.html).toContain('&lt;img src=x&gt; &amp; Co')
  expect(mail.html).not.toContain('<img')
  expect(mail.html).toContain('5:36')
  expect(mail.html).toContain('attendance was not changed')
})

test('a failed reporting lookup cannot block the primary account notice', async () => {
  await event(heartbeat)
  await event(quit, 1)
  const list = db.list.bind(db)
  db.list = (collection, ...args) => {
    if (collection === 'teams') throw new Error('unavailable')
    return list(collection, ...args)
  }
  expect((await sweep(2)).sent).toBe(1)
  expect(sendEmail.mock.calls[0][0].to).toBe(user.email)
  expect(sendEmail.mock.calls[0][0].cc).toBeUndefined()
  expect(sendEmail.mock.calls[0][0].text).toContain('UTC')
})

test('no active admin or reporting lead: inbox retries never duplicate the account email', async () => {
  await db.mutate('users', 'admin', row => ({ ...row, isActive: false }))
  await event(heartbeat)
  await event(quit, 1)
  await sweep(2)
  await sweep(4)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sendEmail.mock.calls[0][0].to).toBe(user.email)
  expect(sendEmail.mock.calls[0][0].cc).toBeUndefined()
})

test('partial SMTP acceptance retries missing recipients without duplicating the admin notice', async () => {
  await db.mutate('employees', 'e', row => ({ ...row, reportingManager: 'boss' }))
  await db.create('employees', { _id: 'boss', userId: 'hr' })
  await db.create('users', { _id: 'hr', employeeId: 'boss', role: 'hr', isActive: true, email: 'hr@example.org' })
  sendEmail.mockResolvedValueOnce({ accepted: ['hr@example.org'], rejected: [user.email] })
  await event(heartbeat)
  expect((await sweep(6)).retry).toBe(1)
  expect((await sweep(8)).sent).toBe(1)
  expect(sendEmail.mock.calls[1][0]).toMatchObject({ to: user.email, cc: ['hr@example.org'], alreadyAccepted: ['hr@example.org'] })
  expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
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
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: user.email, text: expect.stringContaining('clocked out automatically') }))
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

test('a stale quit preview cannot clock someone out or silently keep them on shift', async () => {
  expect(await event(heartbeat)).toMatchObject({ willClockOut: true })
  await expect(event({ ...quit, expectedClockOut: false })).rejects.toThrow('Active desktops changed')
  expect(await event(other)).toMatchObject({ willClockOut: false })
  await expect(event({ ...quit, expectedClockOut: true })).rejects.toThrow('Active desktops changed')
  await expect(event({ ...quit, expectedClockOut: 'yes' })).rejects.toThrow('Invalid desktop event')
  expect(await db.get('attendances', 's')).toEqual(shift)
  expect(await event({ ...quit, expectedClockOut: false })).toMatchObject({ checkedOut: false })
  expect(await event(other)).toMatchObject({ willClockOut: true })
})

const recovered = (previousRecoveryId, minute) => event({ ...heartbeat, previousRecoveryId }, minute)
const confirm = (incidentId, minute) => event({ ...quit, action: 'confirm-force-quit', incidentId }, minute)

test.each(['cron', 'other desktop', 'Windows reconnect'])('Windows stops without a quit event: %s detects the lost device once', async trigger => {
  await event(heartbeat)
  await event(other, 2)
  await event(other, 4)
  expect(await incidents()).toBe(0)
  if (trigger === 'cron') await sweep(5)
  else await event(trigger === 'other desktop' ? other : heartbeat, 5)
  expect(await incidents()).toBe(1)
  const session = await db.get('desktopsessions', 'u')
  expect(session.devices.map(d => d.platform)).toEqual(trigger === 'Windows reconnect' ? ['linux', 'win32'] : ['linux'])
  expect(session.dueAt).toEqual(at(trigger === 'other desktop' ? 10 : 9))
  await Promise.all([sweep(6), event(other, 6)])
  await sweep(7)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sendEmail.mock.calls[0][0].text).toContain('Windows')
  expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
  expect(enqueueBackgroundJob.mock.calls[0][1].message).toContain('Windows')
  expect((await db.list('desktopincidents')).records[0]).toMatchObject({
    kind: 'offline', lastSeen: at(0), platform: 'win32',
  })
  expect(await db.count('desktopquitcounts')).toBe(0)
  expect(await db.get('attendances', 's')).toEqual(shift)
})

test('a delayed watchdog batches simultaneous outages and rearms only when a desktop returns', async () => {
  await event(heartbeat)
  await event(other)
  await Promise.all([sweep(6), sweep(6)])
  expect(await incidents()).toBe(1)
  expect(await db.get('desktopsessions', 'u')).toBeNull()
  await event(heartbeat, 7)
  await sweep(12)
  expect(await incidents()).toBe(2)
  expect(await db.get('attendances', 's')).toEqual(shift)
})

test.each(['maintenance', 'suspend'])('a Windows %s timeout is silent while another desktop is running', async action => {
  await event(heartbeat)
  await event({ ...quit, action }, 1)
  for (const minute of [2, 6, 10, 14]) await event(other, minute)
  await sweep(16)
  expect(await incidents()).toBe(0)
  expect((await db.get('desktopsessions', 'u')).dueAt).toEqual(at(19))
  await sweep(19)
  expect(await incidents()).toBe(1)
  expect(sendEmail.mock.calls[0][0].text).toContain('Linux')
})

test('Windows process disappears during sign-in refresh: quick restart warns once without a force-quit confirmation', async () => {
  const store = new Map()
  const askForceQuit = jest.fn(async () => false)
  let minute = 0
  const launch = () => createDesktopSession({
    platform: heartbeat.platform, sessionId: heartbeat.sessionId, store, askForceQuit, onStatus: jest.fn(),
    fetch: async (_, options) => {
      if (minute === 1) throw new Error('Connection dropped during refresh')
      const result = await event(JSON.parse(options.body), minute)
      return { ok: true, json: async () => result }
    },
  })
  const first = launch()
  let next
  try {
    await first.start('original', 'u')
    minute = 1
    await first.start('new', 'u')
    // No quit event, no clean shutdown, same installation on next launch.
    minute = 2
    next = launch()
    await next.start('new', 'u')
    await next.pulse()
    expect(askForceQuit).toHaveBeenCalledTimes(1)
    await sweep(4)
    await sweep(5)
    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
    expect(enqueueBackgroundJob.mock.calls[0][1].data.reason).toBe('desktop_interruption')
    expect(await db.count('desktopquitcounts')).toBe(0)
    expect(await db.get('attendances', 's')).toEqual(shift)
  } finally { first.stop(); next?.stop() }
})

test('idle availability suppresses only the same user and employee reminder, without starting monitoring', async () => {
  await db.mutate('attendances', 's', row => ({ ...row, status: 'present', checkOut: at(-20) }))
  await event(heartbeat)
  expect(await desktopReminder(db, 'u', 'e', at(1))).toBeNull()
  expect(await desktopReminder(db, 'u', 'different', at(1))).toBeTruthy()
  expect(await desktopReminder(db, 'different', 'e', at(1))).toBeTruthy()
  expect(await desktopReminder(db, 'u', 'e', at(2))).toBeTruthy()
  await event(other, 2)
  await event({ ...heartbeat, unavailable: true }, 2)
  expect(await desktopReminder(db, 'u', 'e', at(2))).toBeNull()
  await event({ ...other, unavailable: true }, 2)
  expect(await desktopReminder(db, 'u', 'e', at(2))).toBeTruthy()
  expect(await db.get('desktopsessions', 'u')).toBeNull()
  await sweep(15)
  expect(await incidents()).toBe(0)
})

test('mobile-only shift stays open without a workstation, offline warning or forced checkout', async () => {
  await db.mutate('attendances', 's', row => ({ ...row, mobileCheckInAt: row.checkIn }))
  expect(await desktopReminder(db, 'u', 'e', at(0))).toBeTruthy()
  await sweep(60)
  expect((await db.get('attendances', 's')).checkOut).toBeFalsy()
  expect(await incidents()).toBe(0)
  expect((await event(heartbeat, 61)).revealDesktop).toBeUndefined()
})

test('mobile presence cannot turn an unconfirmed restart or a stale desktop into checkout', async () => {
  await db.mutate('attendances', 's', row => ({ ...row, checkIn: at(-0.5), mobileCheckInAt: at(-0.5) }))
  const { recoveryId } = await event(heartbeat)
  expect((await recovered(recoveryId, 0.1)).interruption.checkoutOn).toBe(1)
  await expect(confirm(recoveryId, 3)).rejects.toMatchObject({ status: 409 })
  await sweep(7)
  expect(await db.count('desktopquitcounts')).toBe(0)
  expect((await db.get('attendances', 's')).checkOut).toBeFalsy()
})

test('a second desktop protects a mobile user from checkout on confirmation', async () => {
  await db.create('userpresences', { _id: 'p', userId: 'u', employeeId: 'e', lastMobileHeartbeat: at(0) })
  const { recoveryId } = await event(heartbeat)
  await event(other)
  expect((await recovered(recoveryId, 1)).interruption.checkoutOn).toBe(1)
  expect((await confirm(recoveryId, 1)).checkedOut).toBe(false)
  expect((await db.get('attendances', 's')).checkOut).toBeFalsy()
})

test('fresh mobile punch reveals one reachable desktop once; a confirmed last quit still closes the shift', async () => {
  await db.mutate('attendances', 's', row => ({ ...row, checkIn: at(0), mobileCheckInAt: at(0) }))
  expect((await event(heartbeat, 0.5)).revealDesktop).toBe(true)
  expect((await event(heartbeat, 0.6)).revealDesktop).toBeUndefined()
  expect((await event(other, 0.7)).revealDesktop).toBeUndefined()
  expect((await event({ ...quit, ...other, action: 'quit' }, 0.8)).checkedOut).toBe(false)
  expect((await event(quit, 1)).checkedOut).toBe(true)
  expect((await db.get('attendances', 's')).autoCheckoutReason).toBe('desktop_quit')
})

test.each(['TalioMobile/Android', 'iPhone'])('%s: visible mobile heartbeat survives desktop activity; first confirmed force quit checks out', async agent => {
  const now = new Date()
  await db.mutate('attendances', 's', row => ({ ...row, date: now, checkIn: new Date(+now - 600000) }))
  getAuthAndDatabase.mockResolvedValue({ success: true, database: db, user })
  const send = async body => (await POST(api(body))).json()
  const { recoveryId } = await send(heartbeat)
  for (const ua of [agent, 'Electron']) {
    const req = api({ visible: true })
    req.headers.set('user-agent', ua)
    expect((await presence(req)).status).toBe(200)
  }
  const { interruption } = await send({ ...heartbeat, previousRecoveryId: recoveryId })
  expect(interruption).toMatchObject({ count: 0, checkoutOn: 1 })
  expect((await db.get('attendances', 's')).checkOut).toBeFalsy()
  expect(await send({ ...quit, action: 'confirm-force-quit', incidentId: recoveryId }))
    .toMatchObject({ checkedOut: true, forceQuitCount: 1 })
  expect(emitAttendanceUpdate).toHaveBeenCalledWith(null, ['u'], { action: 'check-out', databaseName: db.databaseName })
  expect(await incidents()).toBe(1)
})

test.each([['u', 'e', -3], ['u', 'other', 0], ['other', 'e', 0]])('stale or unrelated mobile presence does not lower the threshold: %s %s %s', async (userId, employeeId, minutes) => {
  await db.create('userpresences', { _id: 'p', userId, employeeId, lastMobileHeartbeat: at(minutes) })
  const { recoveryId } = await event(heartbeat)
  expect((await recovered(recoveryId, 1)).interruption.checkoutOn).toBe(4)
  expect((await confirm(recoveryId, 1)).checkedOut).toBe(false)
})

test('one warning per unexpected restart; only the fourth confirmed force quit ends the shift', async () => {
  let { recoveryId } = await event(heartbeat)
  for (let i = 1; i <= 4; i++) {
    const result = await recovered(recoveryId, i)
    expect(result.interruption).toMatchObject({ id: recoveryId, count: i - 1, checkoutOn: 4 })
    expect(await recovered(recoveryId, i)).toEqual(result)
    const report = await confirm(recoveryId, i)
    expect(report).toMatchObject({ forceQuitCount: i, checkedOut: i === 4 })
    if (i < 4) {
      await expect(confirm(recoveryId, i)).rejects.toMatchObject({ status: 409 })
      expect(await db.get('attendances', 's')).toEqual(shift)
      expect(await recovered(recoveryId, i)).not.toHaveProperty('interruption')
    }
    await sweep(i)
    expect(sendEmail).toHaveBeenCalledTimes(i)
    expect(sendEmail.mock.calls.at(-1)[0].text).toContain('force quit #' + i)
    expect(sendEmail.mock.calls.at(-1)[0].text).toContain(i < 4 ? 'still clocked in' : 'clocked out automatically')
    expect(sendEmail.mock.calls.at(-1)[0].html).toContain(i < 4 ? 'still clocked in' : 'clocked out automatically')
    expect(enqueueBackgroundJob).toHaveBeenCalledTimes(i)
    expect(enqueueBackgroundJob.mock.calls.at(-1)[1].data.reason).toBe('desktop_force_quit')
    recoveryId = result.recoveryId
  }
  expect(await db.get('attendances', 's')).toMatchObject({
    checkOut: at(4), autoCheckedOut: true, autoCheckoutReason: 'desktop_force_quit',
  })
  expect(await db.get('desktopsessions', 'u')).toBeNull()
  await sweep(15)
  expect(await incidents()).toBe(4)
})

test('unconfirmed crash warns without a strike; no forged, expired or mismatched confirmations', async () => {
  const { recoveryId } = await event(heartbeat)
  await expect(confirm(recoveryId, 0)).rejects.toMatchObject({ status: 409 })
  await expect(recovered('bad-id', 0)).rejects.toMatchObject({ status: 400 })
  await recovered(recoveryId, 1)
  await expect(confirm(randomUUID(), 1)).rejects.toMatchObject({ status: 409 })
  await expect(event({ ...quit, action: 'confirm-force-quit', incidentId: recoveryId, platform: 'linux' }, 1))
    .rejects.toMatchObject({ status: 409 })
  await sweep(3)
  await expect(confirm(recoveryId, 3)).rejects.toMatchObject({ status: 409 })
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sendEmail.mock.calls[0][0].text).toContain('not counted')
  expect(await db.count('desktopquitcounts')).toBe(0)
  expect(await db.get('attendances', 's')).toEqual(shift)
})

test('counts survive a lost connection, never close a second desktop and reset on a new check-in', async () => {
  let { recoveryId } = await event(heartbeat)
  for (let i = 1; i <= 3; i++) {
    const next = await recovered(recoveryId, i)
    await confirm(recoveryId, i)
    recoveryId = next.recoveryId
  }
  await sweep(9)
  const reconnect = await recovered(recoveryId, 10)
  expect(reconnect.interruption).toMatchObject({ id: recoveryId, count: 3 })
  await event(other, 10)
  const restart = await recovered(reconnect.recoveryId, 11)
  expect(restart.interruption.count).toBe(3)
  expect(await confirm(reconnect.recoveryId, 11)).toMatchObject({ forceQuitCount: 4, checkedOut: false })
  expect(await db.get('attendances', 's')).toEqual(shift)
  await db.mutate('attendances', 's', row => ({ ...row, checkIn: at(12) }))
  const fresh = await recovered(restart.recoveryId, 13)
  expect(fresh.interruption).toBeUndefined()
  expect((await recovered(fresh.recoveryId, 14)).interruption.count).toBe(0)
  expect(await confirm(fresh.recoveryId, 14)).toMatchObject({ forceQuitCount: 1, checkedOut: false })
})

test('concurrent confirmations are single-use and a delayed sweep cannot double-alert a reconnect', async () => {
  const { recoveryId } = await event(heartbeat)
  const next = await recovered(recoveryId, 1)
  const results = await Promise.allSettled([confirm(recoveryId, 1), confirm(recoveryId, 1)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect((await db.get('desktopquitcounts', 'u')).count).toBe(1)
  expect((await recovered(next.recoveryId, 7)).interruption.id).toBe(next.recoveryId)
  await sweep(9)
  expect(sendEmail).toHaveBeenCalledTimes(2)
  expect((await db.list('desktopincidents')).records.map(row => row.kind)).toEqual(['force_quit', 'interruption'])
})

test.each([true, false])('Windows End Task recovery after timeout, sweep first: %s', async swept => {
  const { recoveryId } = await event(heartbeat)
  if (swept) {
    await sweep(6)
    expect(enqueueBackgroundJob.mock.calls[0][1].title).toBe('Windows desktop signal lost')
    expect(enqueueBackgroundJob.mock.calls[0][1].message).toContain('No quit was confirmed')
  }
  const restart = await recovered(recoveryId, 9)
  expect(restart.interruption.id).toBe(recoveryId)
  expect(await recovered(recoveryId, 9)).toEqual(restart)
  expect(await confirm(recoveryId, 10)).toMatchObject({ forceQuitCount: 1, checkedOut: false })
  await sweep(11)
  const notices = enqueueBackgroundJob.mock.calls.map(call => call[1])
  expect(notices.map(n => n.data.reason)).toEqual(swept ? ['desktop_offline', 'desktop_force_quit'] : ['desktop_force_quit'])
  expect(notices.at(-1).title).toBe('Windows End Task confirmed')
  expect(notices.at(-1).message).toContain('Windows')
  expect(await db.get('attendances', 's')).toEqual(shift)
})

test('late unconfirmed restart does not duplicate an outage warning or record a strike', async () => {
  const { recoveryId } = await event(heartbeat)
  await sweep(6)
  await recovered(recoveryId, 8)
  await sweep(11)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(await db.count('desktopquitcounts')).toBe(0)
  expect((await recovered(recoveryId, 11)).interruption).toBeUndefined()
})

test('expired Windows markers cannot cross device or check-in boundaries', async () => {
  const { recoveryId } = await event(heartbeat)
  await sweep(6)
  expect((await event({ ...heartbeat, previousRecoveryId: recoveryId, sessionId: randomUUID() }, 7)).interruption).toBeUndefined()
  await db.mutate('attendances', 's', row => ({ ...row, checkIn: at(8) }))
  expect((await recovered(recoveryId, 9)).interruption).toBeUndefined()
})

test('quit and warning creation roll back together', async () => {
  await event(heartbeat)
  db.failCreate = 'desktopincidents'
  await expect(event(quit)).rejects.toThrow('Simulated write failure')
  expect(await db.get('attendances', 's')).toEqual(shift)
  expect(await db.get('desktopsessions', 'u')).toBeTruthy()
})

test('the fourth confirmation cannot check out a mismatched employee or leave a partial count', async () => {
  let { recoveryId } = await event(heartbeat)
  for (let i = 1; i <= 3; i++) {
    const next = await recovered(recoveryId, i)
    await confirm(recoveryId, i)
    recoveryId = next.recoveryId
  }
  await recovered(recoveryId, 4)
  await db.mutate('employees', 'e', row => ({ ...row, userId: 'different' }))
  await expect(confirm(recoveryId, 4)).rejects.toMatchObject({ status: 403 })
  expect((await db.get('desktopquitcounts', 'u')).count).toBe(3)
  expect((await db.get('desktopincidents', recoveryId)).kind).toBe('interruption')
  expect(await db.get('attendances', 's')).toEqual(shift)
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
  const { recoveryId } = await event(heartbeat)
  await event({ ...quit, action }, 1)
  await sweep(12)
  expect((await recovered(recoveryId, 13)).interruption).toBeUndefined()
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

test('delivery diagnostics expose only the channel stage and allowlisted codes', async () => {
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    enqueueBackgroundJob.mockRejectedValueOnce(Object.assign(new Error(user.email), { code: user.email }))
    sendEmail.mockRejectedValueOnce(Object.assign(new Error(user.email), { code: 'EAUTH' }))
    await event(heartbeat)
    expect(await sweep(6)).toMatchObject({ retry: 1 })
    expect(warning.mock.calls).toEqual([
      ['[DesktopWatchdog] Delivery failed', { stage: 'admin-notification', code: 'unknown' }],
      ['[DesktopWatchdog] Delivery failed', { stage: 'smtp', code: 'EAUTH' }],
    ])
    expect(await sweep(7)).toMatchObject({ sent: 1 })
  } finally {
    warning.mockRestore()
  }
})

test.each([[451, 5], [550, 1], [user.email, 1]])('SMTP response %s uses a bounded retry without exposing provider messages', async (responseCode, delay) => {
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    sendEmail.mockRejectedValueOnce(Object.assign(new Error(user.email), { code: 'EMESSAGE', responseCode }))
    await event(heartbeat)
    expect(await sweep(6)).toMatchObject({ retry: 1 })
    const expected = { stage: 'smtp', code: 'EMESSAGE' }
    if (Number.isInteger(responseCode)) expected.smtp = responseCode
    expect(warning.mock.calls).toEqual([['[DesktopWatchdog] Delivery failed', expected]])
    expect(await sweep(6 + delay - 1)).toMatchObject({ sent: 0 })
    expect(await sweep(6 + delay)).toMatchObject({ sent: 1 })
    expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
  } finally {
    warning.mockRestore()
  }
})

test('sender cooldown pauses watchdog mail without spending retries or repeating admin notifications', async () => {
  const system = workflowStore()
  await recordSenderLimit(system, new Date())
  await event(heartbeat)
  expect(await runDesktopWatchdog(db, at(6), Infinity, system)).toMatchObject({ retry: 1 })
  expect(sendEmail).not.toHaveBeenCalled()
  expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
  const [pending] = (await db.list('desktopincidents')).records
  expect(pending).toMatchObject({ attempts: 0, status: 'retry', adminsQueuedAt: at(6) })
  expect(await runDesktopWatchdog(db, pending.retryAt, Infinity, workflowStore())).toMatchObject({ sent: 1 })
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(enqueueBackgroundJob).toHaveBeenCalledTimes(1)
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

test.each(['darwin', 'win32', 'linux'])('%s: four interrupted processes through the API, employee mail and admin alerts', async platform => {
  const current = new Date()
  await db.mutate('attendances', 's', row => ({ ...row, date: current, checkIn: new Date(+current - 3600000) }))
  getAuthAndDatabase.mockResolvedValue({ success: true, user, database: db })
  const store = new Map()
  const sessionId = randomUUID()
  const askForceQuit = jest.fn(async () => true)
  const onConfirmation = jest.fn()
  for (let i = 0; i <= 4; i++) {
    // Each new process inherits only the persistent marker, not the prior timer or auth state.
    const disk = new Map(store)
    const client = createDesktopSession({
      baseUrl: 'https://example.test', platform, sessionId, store: disk, askForceQuit, onConfirmation,
      onStatus: jest.fn(), fetch: (url, options) => POST(new Request(url, options)),
    })
    try {
      await client.start('sample')
      await new Promise(resolve => setImmediate(resolve))
      await client.pulse()
      expect(askForceQuit).toHaveBeenCalledTimes(i)
      expect(onConfirmation).toHaveBeenCalledTimes(i)
      if (i) expect(onConfirmation).toHaveBeenLastCalledWith(expect.objectContaining({ forceQuitCount: i, checkedOut: i === 4 }))
      await runDesktopWatchdog(db, new Date(), Infinity)
      expect(sendEmail).toHaveBeenCalledTimes(i)
      expect(enqueueBackgroundJob).toHaveBeenCalledTimes(i)
      store.clear()
      for (const [key, value] of disk) store.set(key, value)
    } finally { client.stop() }
  }
  expect(await db.get('attendances', 's')).toMatchObject({ autoCheckoutReason: 'desktop_force_quit' })
  expect(store.size).toBe(0)
})
test('heartbeat requires bearer auth, respects plan denial and cannot choose the user, shift or tenant', async () => {
  expect((await POST(api(heartbeat, ''))).status).toBe(401)
  expect(getAuthAndDatabase).not.toHaveBeenCalled()
  getAuthAndDatabase.mockResolvedValueOnce({ success: false, status: 403 })
  expect((await POST(api(heartbeat))).status).toBe(403)
  for (const sessionClient of ['android', 'ios', 'web']) {
    getAuthAndDatabase.mockResolvedValueOnce({ success: true, user: { ...user, sessionClient }, database: db })
    expect((await POST(api(heartbeat))).status).toBe(403)
  }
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
