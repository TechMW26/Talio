import { randomUUID } from 'node:crypto'
import { finishAttendance } from '@/lib/attendanceNotificationScheduler'
import { getAttendanceDayRange } from '@/lib/attendanceAutoCheckout'
import { getTimezone } from '@/lib/timezone'
import { activeDesktopDevice, mobileIsLive, noteIdleDesktop, recentMobileCheckIn } from './desktopAvailability.server'
import { requiredDesktopReview } from './desktopClockPolicy.server'
import { workerReady } from './watchdogStatus.server'
import { ATTENDANCE_DATABASE_OPTIONS, attendanceId, attendanceError } from '@/lib/platform/firestoreAttendance.server'

export const WATCHDOG_STORE = {
  ...ATTENDANCE_DATABASE_OPTIONS,
  queryFields: {
    ...ATTENDANCE_DATABASE_OPTIONS.queryFields,
    users: [...ATTENDANCE_DATABASE_OPTIONS.queryFields.users, 'role'],
    teams: ['members'],
    userpresences: ['userId'],
    desktopsessions: ['dueAt'],
    desktopincidents: ['retryAt'],
  },
}

const MINUTE = 60_000
const GRACE = 5 * MINUTE
const CONFIRM_WINDOW = 2 * MINUTE
const CHECKOUT_ON = 4
const uuid = value => typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const idle = { monitored: false, checkedOut: false }
const eq = (field, value) => ({ field, operator: '==', value })
const open = (record, employeeId) => record?.status === 'in-progress' && !record.checkOut &&
  record.checkIn && attendanceId(record.employee) === employeeId

export function validDesktopEvent(body) {
  return body && ['heartbeat', 'quit', 'suspend', 'maintenance', 'confirm-force-quit'].includes(body.action) &&
    ['darwin', 'win32', 'linux'].includes(body.platform) &&
    uuid(body.sessionId) &&
    (body.expectedClockOut === undefined || (body.action === 'quit' && typeof body.expectedClockOut === 'boolean')) &&
    (body.unavailable === undefined || (body.action === 'heartbeat' && typeof body.unavailable === 'boolean')) &&
    (body.previousRecoveryId === undefined || (body.action === 'heartbeat' && uuid(body.previousRecoveryId))) &&
    (body.action !== 'confirm-force-quit' || uuid(body.incidentId)) &&
    (body.action === 'heartbeat' || (typeof body.attendanceId === 'string' && body.attendanceId.length <= 120 && !!body.attendanceId))
}

// Keep a single row per tenant user so two desktops and a concurrent sweep
// serialize on the same document. Never accept a user, email or clock from the client.
async function queueIncident(tx, session, kind, now, details = {}) {
  const incident = {
    _id: randomUUID(), userId: session._id, employeeId: session.employeeId,
    attendanceId: session.attendanceId, checkIn: session.checkIn, kind, lastSeen: session.lastSeen,
    createdAt: now, retryAt: now, attempts: 0, ...details,
  }
  if (incident.retryAt === null) delete incident.retryAt
  await tx.create('desktopincidents', incident)
}

// End Task can stop every Talio process before any quit callback runs. Schedule
// the earliest device expiry, not the last one for the whole account.
const nextExpiry = devices => new Date(Math.min(...devices.map(device => +new Date(device.until))))

// Both a cron tick and an incoming pulse can be first to observe an outage.
// Prune and enqueue in the same transaction, coalescing simultaneous losses.
function reconcileDevices(session, now, returning) {
  const live = [], expired = []
  for (const device of session.devices) {
    if (new Date(device.until) > now || device === returning) live.push(device)
    else expired.push(device)
  }
  // Don't warn about a sleeping/updating device while another desktop is up.
  const missing = live.length ? expired.filter(device => !device.paused) : expired
  return { live, missing }
}

// Keep only the latest expired marker per Windows installation, never a live
// lease. A late restart must still match the account, employee and exact shift.
async function windowsRecovery(tx, session, missing, joining) {
  const expired = missing.filter(d => !d.paused && d.platform === 'win32' && d.recoveryId)
  if (!expired.length && !joining) return {}
  const saved = await tx.get('desktoprecoveries', session._id)
  const same = saved?.employeeId === session.employeeId && saved.attendanceId === session.attendanceId &&
    +new Date(saved.checkIn) === +new Date(session.checkIn)
  const markers = new Map(same ? saved.markers.map(m => [m.id, m]) : [])
  const previous = markers.get(joining?.sessionId)
  for (const { id, recoveryId } of expired) markers.set(id, { id, recoveryId })
  if (joining) markers.delete(joining.sessionId)
  return {
    recovered: previous && previous.recoveryId === joining.previousRecoveryId,
    async save() {
      if (!markers.size) {
        if (saved) await tx.delete('desktoprecoveries', session._id)
        return
      }
      const entry = { _id: session._id, employeeId: session.employeeId, attendanceId: session.attendanceId,
        checkIn: session.checkIn, markers: [...markers.values()].slice(-10) }
      if (saved) await tx.replace('desktoprecoveries', entry)
      else await tx.create('desktoprecoveries', entry)
    },
  }
}

async function reportMissing(tx, session, live, missing, now) {
  if (missing.length) {
    const device = missing.length === 1 ? missing[0] : null
    await queueIncident(tx, session, 'offline', now, {
      lastSeen: device?.lastSeen || session.lastSeen,
      platform: device?.platform || null,
      otherDesktopActive: live.some(item => !item.paused),
    })
  }
}

async function checkOut(tx, session, record, now, reason, review) {
  const employee = await tx.get('employees', session.employeeId)
  if (!employee || (employee.userId && attendanceId(employee.userId) !== session._id)) throw attendanceError('Employee mismatch', 403)
  const settings = (await tx.list('companysettings', { limit: 1 })).records[0] || {}
  const company = employee.company ? await tx.get('companies', attendanceId(employee.company))
    : (await tx.list('companies', { limit: 1 })).records[0]
  const timezone = getTimezone(company?.timezone || company?.workingHours?.timezone || settings.timezone)
  const { start, end } = getAttendanceDayRange(now, timezone)
  if (!(new Date(record.date) >= start && new Date(record.date) <= end && new Date(record.checkIn) < now)) {
    throw attendanceError('Shift no longer current', 409)
  }
  const { records } = await tx.list('leaves', { filters: [
    eq('employee', attendanceId(employee)), eq('status', 'approved'),
    { field: 'startDate', operator: '<=', value: now }, { field: 'endDate', operator: '>=', value: start },
  ], limit: 20, requireComplete: true })
  const early = records.find(item => item.requestType === 'early_leave')
  const next = finishAttendance(record, now, {
    ...settings, ...company?.workingHours, timezone, breakTimings: company?.breakTimings || settings.breakTimings,
  }, { checkOutStatus: 'auto-checkout', autoCheckedOut: true, autoCheckoutAt: now, autoCheckoutReason: reason,
    ...(review && { desktopReviewRevision: review.revision }) })
  if (early) Object.assign(next, {
    status: 'present', earlyLeaveApproved: true, earlyLeaveRequest: early._id,
    statusReason: 'Approved early leave at ' + (early.earlyLeaveTime || 'the requested time'),
  })
  await tx.replace('attendances', next)
  await tx.delete('desktopsessions', session._id)
  if (review) await tx.delete('desktopavailability', session._id)
}

async function currentRule(tx, session) {
  const review = await tx.get('desktopclockreviews', session.employeeId)
  if (review?.decision !== 'required') return null
  const employee = await tx.get('employees', session.employeeId)
  if (attendanceId(employee?.userId) !== session._id) return null
  return requiredDesktopReview(tx, employee, review)
}

async function anotherDesktop(tx, session, id, now) {
  for (const device of session.devices) {
    if (new Date(device.lastSeen) > now) throw attendanceError('Newer desktop activity', 409)
    if (device.id !== id && await activeDesktopDevice(tx, session._id, device, now)) return true
  }
  return false
}

async function confirmedClosure(tx, session, shift, now, review, platform, cause) {
  await checkOut(tx, session, shift, now, 'desktop_inactive', review)
  await queueIncident(tx, session, 'inactive', now, {
    checkedOut: true, cause, platform, reviewRevision: review.revision,
  })
}

// Called inside the worker transaction. A closure is a process observation,
// never proof of intent. A lost heartbeat by itself is not a closure.
export async function observeWorkerExit(tx, worker, now) {
  const { userId, employeeId, deviceId } = worker
  const session = await tx.get('desktopsessions', userId)
  const device = session?.devices.find(d => d.id === deviceId && d.loginId === worker._id)
  if (!device && worker.quit && +now - +new Date(worker.quit.at) < 65000) {
    return { confirmedQuit: true, attendanceId: worker.quit.attendanceId }
  }
  if (!device || session.employeeId !== employeeId || !workerReady(worker, userId, employeeId, device, now) ||
      !await activeDesktopDevice(tx, userId, device, now)) return null
  const review = await currentRule(tx, session)
  if (!review) return null
  const shift = await tx.get('attendances', session.attendanceId)
  if (!open(shift, employeeId) || +new Date(shift.checkIn) !== +new Date(session.checkIn) ||
      new Date(worker.lastSeen) < new Date(shift.checkIn)) return null
  const checkedOut = !await anotherDesktop(tx, session, deviceId, now)
  if (checkedOut) await confirmedClosure(tx, session, shift, now, review, 'win32', 'worker')
  else {
    const devices = session.devices.filter(d => d.id !== deviceId)
    await tx.replace('desktopsessions', { ...session, devices, dueAt: nextExpiry(devices) })
  }
  return { unexpected: true, attendanceId: session.attendanceId, checkedOut }
}

// The counter outlives a device lease, but never a shift (including a reopened
// attendance row). Keep warnings separate from the employee's actual timecard.
async function quitCounter(tx, session) {
  const previous = await tx.get('desktopquitcounts', session._id)
  const sameShift = previous?.employeeId === session.employeeId &&
    previous.attendanceId === session.attendanceId && +new Date(previous.checkIn) === +new Date(session.checkIn)
  return { previous, count: sameShift ? previous.count : 0 }
}

// One unclean restart is evidence of an interruption, not evidence of intent.
// Rotate the server-issued marker and allow the same first pulse to be retried.
async function recoverDesktop(tx, session, shift, device, previousId, now, alreadyReported) {
  if (previousId === device.recoveryId) {
    const { count } = await quitCounter(tx, session)
    const checkoutOn = await mobileIsLive(tx, session, shift, now) ? 1 : CHECKOUT_ON
    device.recoveryId = randomUUID()
    device.interruption = { id: previousId, count, checkoutOn, expiresAt: new Date(+now + CONFIRM_WINDOW) }
    await queueIncident(tx, session, 'interruption', now, {
      _id: previousId, platform: device.platform,
      // After a signal-loss alert, notify again only on explicit confirmation.
      retryAt: alreadyReported ? null : device.interruption.expiresAt,
    })
  }
  if (device.interruption?.id === previousId && new Date(device.interruption.expiresAt) > now) {
    return device.interruption
  }
}

async function confirmForceQuit(tx, session, shift, device, event, lastDesktop, now) {
  const prompt = device?.interruption
  if (!prompt || prompt.id !== event.incidentId || new Date(prompt.expiresAt) <= now) {
    throw attendanceError('No pending desktop interruption', 409)
  }
  const alert = await tx.get('desktopincidents', prompt.id)
  const { previous, count } = await quitCounter(tx, session)
  if (alert?.kind !== 'interruption' || alert.userId !== session._id || alert.employeeId !== session.employeeId ||
      alert.attendanceId !== session.attendanceId || alert.platform !== event.platform || count !== prompt.count) {
    throw attendanceError('Stale desktop interruption', 409)
  }
  const counter = {
    _id: session._id, employeeId: session.employeeId, attendanceId: session.attendanceId,
    checkIn: session.checkIn, count: count + 1,
  }
  const checkedOut = lastDesktop && counter.count >= prompt.checkoutOn
  if (checkedOut) await checkOut(tx, session, shift, now, 'desktop_force_quit')
  if (previous) await tx.replace('desktopquitcounts', counter)
  else await tx.create('desktopquitcounts', counter)
  await tx.replace('desktopincidents', {
    ...alert, kind: 'force_quit', confirmedAt: now, count: counter.count, checkedOut, retryAt: now,
  })
  delete device.interruption
  return { checkedOut, forceQuitCount: counter.count }
}

export async function recordDesktopEvent(database, user, event, now = new Date()) {
  if (!validDesktopEvent(event)) throw attendanceError('Invalid desktop event')
  const userId = attendanceId(user._id || user.userId)
  const employeeId = attendanceId(user.employeeId)
  if (!userId || !employeeId) return idle
  return database.transaction(async tx => {
    const current = await tx.get('desktopsessions', userId)
    const { records } = await tx.list('attendances', {
      filters: [eq('employee', employeeId), eq('status', 'in-progress'),
        { field: 'checkIn', operator: '>', value: new Date(+now - 24 * 60 * MINUTE) },
        { field: 'checkIn', operator: '<=', value: now }], limit: 10, requireComplete: true,
    })
    const shifts = records.filter(row => open(row, employeeId))
    if (shifts.length > 1) throw attendanceError('Ambiguous active shift', 409)
    const shift = shifts[0]
    if (!shift) {
      if (current) await tx.delete('desktopsessions', userId)
      if (event.action === 'heartbeat') await noteIdleDesktop(tx, userId, employeeId, event, now, user.sessionRecordId)
      return idle
    }
    const shiftId = attendanceId(shift)
    const sameShift = current?.employeeId === employeeId && current.attendanceId === shiftId &&
      +new Date(current.checkIn) === +new Date(shift.checkIn)
    const session = sameShift ? current : { _id: userId, employeeId, attendanceId: shiftId, checkIn: shift.checkIn, devices: [] }
    const windowsPulse = event.action === 'heartbeat' && event.platform === 'win32'
    const returning = windowsPulse && event.previousRecoveryId && session.devices.find(d =>
      !d.paused && d.id === event.sessionId && d.platform === event.platform && d.recoveryId === event.previousRecoveryId)
    const { live: devices, missing } = reconcileDevices(session, now, returning)
    const registered = devices.find(item => item.id === event.sessionId && item.platform === event.platform)
    const recovery = await windowsRecovery(tx, session, missing, windowsPulse && !registered ? event : null)
    const others = devices.filter(item => item.id !== event.sessionId)
    if (event.action !== 'heartbeat' && (event.attendanceId !== shiftId || !registered)) {
      throw attendanceError('No matching active desktop session', 409)
    }
    const review = sameShift && (event.action === 'quit' || event.previousRecoveryId || event.action === 'confirm-force-quit')
      ? await currentRule(tx, session) : null
    if (review && event.action === 'confirm-force-quit') throw attendanceError('No pending confirmation', 409)
    if (review && event.action === 'heartbeat' && !event.unavailable && event.previousRecoveryId &&
        registered?.recoveryId === event.previousRecoveryId && !registered.paused && !registered.unavailable &&
        !await anotherDesktop(tx, session, event.sessionId, now)) {
      await confirmedClosure(tx, session, shift, now, review, event.platform, 'restart')
      return { monitored: false, checkedOut: true }
    }
    const result = { monitored: true, checkedOut: false, attendanceId: shiftId }
    // Preview the existing last-desktop rule. The transaction, never the
    // client, decides the outcome; reject a stale confirmation.
    if (event.action === 'heartbeat') result.willClockOut = !others.length
    if (event.action === 'quit') {
      if (event.expectedClockOut !== undefined && event.expectedClockOut !== !others.length) {
        throw attendanceError('Active desktops changed', 409)
      }
      const worker = review && registered.platform === 'win32' && registered.loginId &&
        await tx.get('desktopworkers', registered.loginId)
      const closing = worker?.deviceId === registered.id && worker.userId === userId
        ? { ...worker, quit: { at: now, attendanceId: shiftId } } : null
      if (!others.length) {
        await checkOut(tx, current, shift, now, 'desktop_quit', review)
        if (closing) await tx.replace('desktopworkers', closing)
        await queueIncident(tx, current, 'quit', now, { platform: registered.platform })
        return { monitored: false, checkedOut: true }
      }
      if (closing) await tx.replace('desktopworkers', closing)
    } else {
      if (others.length >= 10) throw attendanceError('Too many active desktops', 429)
      const paused = event.action === 'maintenance' || event.action === 'suspend'
      const device = {
        ...(paused ? {} : registered), id: event.sessionId, platform: event.platform,
        lastSeen: now, paused, unavailable: event.unavailable === true,
        loginId: user.sessionRecordId || null,
        until: new Date(+now + (paused ? 15 * MINUTE : GRACE)),
      }
      if (event.action === 'confirm-force-quit') {
        const confirmation = await confirmForceQuit(tx, current, shift, device, event, !others.length, now)
        if (confirmation.checkedOut) return { monitored: false, ...confirmation }
        Object.assign(result, confirmation)
      } else if (event.action === 'heartbeat') {
        // The existing user-scoped check-in event requests a pulse; the timer
        // covers missed events. Only the first device on this shift can reveal.
        if (!sameShift && !event.unavailable && recentMobileCheckIn(shift, now)) result.revealDesktop = true
        if (recovery.recovered) device.recoveryId = event.previousRecoveryId
        if (review && event.previousRecoveryId) {
          device.recoveryId = randomUUID()
          delete device.interruption
        } else if ((registered || recovery.recovered) && event.previousRecoveryId) {
          const interruption = await recoverDesktop(tx, session, shift, device, event.previousRecoveryId, now, recovery.recovered)
          if (interruption) result.interruption = interruption
        }
        if (!device.recoveryId) device.recoveryId = randomUUID()
        result.recoveryId = device.recoveryId
      }
      others.push(device)
    }
    // Mongo transactions require all list queries before any staged writes.
    await recovery.save?.()
    await reportMissing(tx, session, devices, missing, now)
    const next = {
      _id: userId, employeeId, attendanceId: shiftId, checkIn: shift.checkIn,
      lastSeen: now, devices: others, dueAt: nextExpiry(others),
    }
    if (current) await tx.replace('desktopsessions', next)
    else await tx.create('desktopsessions', next)
    return result
  })
}

// An expired lease is evidence of lost contact, not evidence of a quit.
export async function expireDesktopSession(database, userId, now = new Date()) {
  return database.transaction(async tx => {
    const session = await tx.get('desktopsessions', userId)
    if (!session || new Date(session.dueAt) > now) return false
    const user = await tx.get('users', userId)
    const shift = await tx.get('attendances', session.attendanceId)
    if (!user || user.isActive === false || attendanceId(user.employeeId) !== session.employeeId ||
        !open(shift, session.employeeId) || +new Date(shift.checkIn) !== +new Date(session.checkIn)) {
      await tx.delete('desktopsessions', userId)
      return false
    }
    const { live, missing } = reconcileDevices(session, now)
    const recovery = await windowsRecovery(tx, session, missing)
    await recovery.save?.()
    await reportMissing(tx, session, live, missing, now)
    if (live.length) {
      await tx.replace('desktopsessions', { ...session, devices: live, dueAt: nextExpiry(live) })
    } else {
      await tx.delete('desktopsessions', session._id)
    }
    return missing.length > 0
  })
}
