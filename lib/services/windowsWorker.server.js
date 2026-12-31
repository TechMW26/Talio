import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { attendanceId } from '@/lib/platform/firestoreAttendance.server'
import { requiredDesktopReview } from './desktopClockPolicy.server'
import { validDesktopDevice } from './desktopAvailability.server'
import { WATCHDOG_STORE, observeWorkerExit } from './desktopWatchdog.server'
import { WATCHDOG_DOWNLOAD, WATCHDOG_ENFORCED, workerReady } from './watchdogStatus.server'
import { emitAttendanceUpdate } from '@/lib/realtimeEvents'

// Separate credentials from Talio logins. No bearer login token goes to the
// helper. Authenticate the routing envelope before opening a tenant database.
const digest = value => createHash('sha256').update(value).digest('hex')
const sign = value => createHmac('sha256', process.env.JWT_SECRET).update('watchdog-v1:' + value).digest()
function issue(tenant, login) {
  const data = Buffer.from(JSON.stringify([tenant, login, randomBytes(24).toString('hex')])).toString('base64url')
  return data + '.' + sign(data).toString('base64url')
}
function decode(value) {
  if (!value || value.length > 1024 || !/^[\w-]+\.[\w-]{43}$/.test(value)) return
  const [data, signature] = value.split('.')
  if (!timingSafeEqual(sign(data), Buffer.from(signature, 'base64url'))) return
  return JSON.parse(Buffer.from(data, 'base64url').toString())
}

async function deviceFor(tx, userId, employeeId, loginId, now) {
  const presence = await tx.get('desktopsessions', userId) || await tx.get('desktopavailability', userId)
  if (presence?.employeeId !== employeeId) return
  const login = await tx.get('usersessions', loginId)
  return presence.devices.find(device => device.platform === 'win32' && device.loginId === loginId &&
    validDesktopDevice(userId, device, login, now))
}

export async function workerSetup(database, user, pair, now = new Date()) {
  const loginId = user.sessionRecordId, employeeId = attendanceId(user.employeeId), userId = attendanceId(user)
  if (user.sessionClient !== 'desktop' || !employeeId || !loginId || !userId) return null
  return database.transaction(async tx => {
    const employee = await tx.get('employees', employeeId)
    if (attendanceId(employee?.userId) !== userId || !(await requiredDesktopReview(tx, employee))) return { required: false }
    const device = await deviceFor(tx, userId, employeeId, loginId, now)
    const current = await tx.get('desktopworkers', loginId)
    const status = { required: true, enforced: WATCHDOG_ENFORCED, download: WATCHDOG_DOWNLOAD,
      desktop: !!device, ready: !!device && workerReady(current, userId, employeeId, device, now) }
    if (!device || !pair) return status
    const code = issue(database.databaseName, loginId)
    const next = { ...current, _id: loginId, pending: { userId, employeeId, deviceId: device.id,
      hash: digest(code), until: new Date(+now + 300000) } }
    if (current) await tx.replace('desktopworkers', next)
    else await tx.create('desktopworkers', next)
    return { ...status, code }
  })
}

export async function workerSignal(credential, state, now = new Date()) {
  const route = decode(credential)
  if (!route || !['pair', 'running', 'closed'].includes(state)) return null
  const [tenant, loginId] = route
  const database = await getFirestoreTenantDatabase(tenant, { ...WATCHDOG_STORE, freshAuthorization: true })
  const result = await database.transaction(async tx => {
    const previous = await tx.get('desktopworkers', loginId)
    const grant = state === 'pair' ? previous?.pending : previous
    if (!grant || grant.hash !== digest(credential) || !(new Date(grant.until || grant.expiresAt) > now)) return null
    const { userId, employeeId, deviceId } = grant
    const login = await tx.get('usersessions', loginId)
    if (!login?.isActive || attendanceId(login.user) !== userId || !(new Date(login.expiresAt) > now)) return null
    const user = await tx.get('users', userId)
    if (!user?.isActive || attendanceId(user.employeeId) !== employeeId) return null
    if (state === 'pair') {
      const device = await deviceFor(tx, userId, employeeId, loginId, now)
      if (device?.id !== deviceId) return null
      const secret = issue(tenant, loginId)
      await tx.replace('desktopworkers', { _id: loginId, userId, employeeId, deviceId,
        hash: digest(secret), expiresAt: login.expiresAt, state: 'running', lastSeen: now })
      return { text: 'paired:' + secret }
    }
    if (new Date(previous.lastSeen) > now) return { text: 'stale' }
    const next = { ...previous, state, lastSeen: now }
    let text = 'ok', notify
    if (state === 'closed' && previous.state === 'running' && +now - +new Date(previous.lastSeen) < 65000) {
      const observed = await observeWorkerExit(tx, previous, now)
      if (observed) {
        next.lastClosure = { at: now, ...observed }
        if (observed.unexpected) text = 'reopen'
        if (observed.checkedOut) notify = userId
      }
    }
    await tx.replace('desktopworkers', next)
    return { text, notify }
  })
  if (result?.notify) emitAttendanceUpdate(null, [result.notify], { action: 'check-out', databaseName: tenant })
  return result?.text || null
}
