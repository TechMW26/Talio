import { randomUUID } from 'node:crypto'
import { finishAttendance } from '@/lib/attendanceNotificationScheduler'
import { getAttendanceDayRange } from '@/lib/attendanceAutoCheckout'
import { getTimezone } from '@/lib/timezone'
import { ATTENDANCE_DATABASE_OPTIONS, attendanceId, attendanceError } from '@/lib/platform/firestoreAttendance.server'

export const WATCHDOG_STORE = {
  ...ATTENDANCE_DATABASE_OPTIONS,
  queryFields: {
    ...ATTENDANCE_DATABASE_OPTIONS.queryFields,
    users: [...ATTENDANCE_DATABASE_OPTIONS.queryFields.users, 'role'],
    desktopsessions: ['dueAt'],
    desktopincidents: ['retryAt'],
  },
}

const MINUTE = 60_000
const GRACE = 5 * MINUTE
const idle = { monitored: false, checkedOut: false }
const eq = (field, value) => ({ field, operator: '==', value })
const open = (record, employeeId) => record?.status === 'in-progress' && !record.checkOut &&
  record.checkIn && attendanceId(record.employee) === employeeId

export function validDesktopEvent(body) {
  return body && ['heartbeat', 'quit', 'suspend', 'maintenance'].includes(body.action) &&
    ['darwin', 'win32', 'linux'].includes(body.platform) &&
    typeof body.sessionId === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.sessionId) &&
    (body.action === 'heartbeat' || (typeof body.attendanceId === 'string' && body.attendanceId.length <= 120 && !!body.attendanceId))
}

// Keep a single row per tenant user so two desktops and a concurrent sweep
// serialize on the same document. Never accept a user, email or clock from the client.
async function incident(tx, session, kind, now) {
  await tx.create('desktopincidents', {
    _id: randomUUID(), userId: session._id, employeeId: session.employeeId,
    attendanceId: session.attendanceId, kind, lastSeen: session.lastSeen,
    createdAt: now, retryAt: now, attempts: 0,
  })
  await tx.delete('desktopsessions', session._id)
}

async function checkOut(tx, employee, record, now) {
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
  }, { checkOutStatus: 'auto-checkout', autoCheckedOut: true, autoCheckoutAt: now, autoCheckoutReason: 'desktop_quit' })
  if (early) Object.assign(next, {
    status: 'present', earlyLeaveApproved: true, earlyLeaveRequest: early._id,
    statusReason: 'Approved early leave at ' + (early.earlyLeaveTime || 'the requested time'),
  })
  await tx.replace('attendances', next)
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
      return idle
    }
    const shiftId = attendanceId(shift)
    const sameShift = current?.employeeId === employeeId && current.attendanceId === shiftId &&
      +new Date(current.checkIn) === +new Date(shift.checkIn)
    const devices = sameShift ? current.devices.filter(item => new Date(item.until) > now) : []
    const others = devices.filter(item => item.id !== event.sessionId)
    if (event.action !== 'heartbeat' && (event.attendanceId !== shiftId || devices.length === others.length)) {
      throw attendanceError('No matching active desktop session', 409)
    }
    if (event.action === 'quit') {
      if (!others.length) {
        const employee = await tx.get('employees', employeeId)
        if (!employee || (employee.userId && attendanceId(employee.userId) !== userId)) throw attendanceError('Employee mismatch', 403)
        await checkOut(tx, employee, shift, now)
        await incident(tx, current, 'quit', now)
        return { monitored: false, checkedOut: true }
      }
    } else {
      if (others.length >= 10) throw attendanceError('Too many active desktops', 429)
      const grace = event.action === 'heartbeat' ? GRACE : 15 * MINUTE
      others.push({ id: event.sessionId, platform: event.platform, until: new Date(now.getTime() + grace) })
    }
    const next = {
      _id: userId, employeeId, attendanceId: shiftId, checkIn: shift.checkIn,
      lastSeen: now, devices: others, dueAt: new Date(Math.max(...others.map(item => +new Date(item.until)))),
    }
    if (current) await tx.replace('desktopsessions', next)
    else await tx.create('desktopsessions', next)
    return { monitored: true, checkedOut: false, attendanceId: shiftId }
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
    await incident(tx, session, 'offline', now)
    return true
  })
}
