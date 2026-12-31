import { createHash } from 'node:crypto'
import { sendEmail } from '@/lib/mailer'
import { desktopWarningContext, warningAddress } from './desktopWarningRecipients.server'
import { desktopWarningEmail } from './desktopWarningEmail'
import { enqueueBackgroundJob } from '@/lib/platform/firestoreBackgroundJobs.server'
import { withFirestoreLease } from '@/lib/platform/firestoreLease.server'
import { attendanceId, listAttendanceRecords } from '@/lib/platform/firestoreAttendance.server'
import { expireDesktopSession } from './desktopWatchdog.server'
import { reserveQueuedMail } from './smtpCooldown.server'

const MAX_ATTEMPTS = 6

// Provider errors can contain addresses, tenant identifiers and credentials.
// Log only stages we define and codes we explicitly recognize.
const deliveryCodes = new Set(['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'EENVELOPE', 'EMESSAGE', 'EDNS',
  'ESOCKET', 'ECONNRESET', 'EPROTOCOL', 'permission-denied', 'failed-precondition', 'resource-exhausted'])

function smtpStatus(stage, error) {
  const smtp = error?.responseCode
  return stage === 'smtp' && Number.isInteger(smtp) && smtp >= 400 && smtp < 600 ? smtp : null
}

function reportDeliveryFailure(stage, error) {
  const code = deliveryCodes.has(error?.code) ? error.code : 'unknown'
  const smtp = smtpStatus(stage, error)
  console.warn('[DesktopWatchdog] Delivery failed', smtp ? { stage, code, smtp } : { stage, code })
}

function warning(event) {
  const when = new Date(event.confirmedAt || event.createdAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
  const platform = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[event.platform]
  const device = platform ? 'Talio Desktop on ' + platform : 'Talio Desktop'
  const checkout = {
    outcome: 'You were clocked out automatically',
    action: 'If you’re still working, reopen Talio Desktop now and clock in again. If this clock-out was unexpected, ask your administrator to review it.',
  }
  if (event.kind === 'inactive') return {
    ...checkout, device, title: 'Required desktop closed',
    reason: 'Your last active Talio desktop closed during your shift.',
    admin: 'was clocked out at ' + when + ' after the last active desktop closed. The cause is unknown.',
  }
  if (event.kind === 'quit') return {
    title: 'Talio Desktop closed during your shift',
    ...checkout, device, reason: 'Your last Talio Desktop session closed before you clocked out.',
    admin: 'quit Talio Desktop and was automatically clocked out at ' + when + '.',
  }
  if (event.kind === 'force_quit') {
    const count = Number.isSafeInteger(event.count) && event.count > 0 ? ' #' + event.count : ''
    return {
      title: event.checkedOut ? 'Automatic clock-out after a force quit' : 'Talio Desktop force quit confirmed',
      ...(event.checkedOut ? checkout : {
        outcome: 'You are still clocked in',
        action: 'Do not force quit Talio Desktop. On your last desktop, Talio clocks you out on the fourth confirmed force quit of the shift, or immediately if you’re active on mobile.',
      }),
      device, reason: 'You confirmed force quit' + count + ' during this shift.',
      admin: 'confirmed force quit' + count + ' on ' + device + ' at ' + when + '.' +
        (event.checkedOut ? ' Automatic clock-out recorded.' : ' Attendance was not changed.'),
    }
  }
  const outcome = 'Your attendance was not changed'
  if (event.kind === 'interruption') return {
    title: 'Talio Desktop restarted unexpectedly',
    device, outcome, reason: 'Talio reconnected after an interruption. This was not counted as a force quit.',
    action: 'Verify that Talio Desktop is connected. If it keeps restarting, contact your administrator.',
    admin: 'reconnected after an unexpected interruption at ' + when + '. No force quit was confirmed. Attendance was not changed.',
  }
  const remaining = event.otherDesktopActive ? ' Another desktop was still connected.' : ''
  return {
    title: 'Talio Desktop lost connection',
    device, outcome, reason: 'Talio Desktop lost its connection during your shift.' + remaining,
    action: 'If you’re still offline, check your network and reopen Talio Desktop now. If you’ve already reconnected, no further action is needed.',
    admin: 'lost contact with ' + device + ' at ' + when + '.' + remaining + ' No quit was confirmed. Attendance was not changed.',
  }
}

async function alertAdmins(database, event, message, employee) {
  const label = [employee?.firstName, employee?.lastName].filter(Boolean).join(' ') || employee?.employeeCode || 'An employee'
  const admins = await listAttendanceRecords(database, 'users', [
    { field: 'role', operator: 'in', value: ['admin', 'owner', 'superadmin', 'super_admin'] },
  ])
  const userIds = admins.filter(user => user.isActive !== false).map(user => attendanceId(user))
  if (!userIds.length) throw new Error('No active tenant administrator')
  const confirmed = event.platform === 'win32' ? 'Windows End Task confirmed' : 'Force quit confirmed'
  await enqueueBackgroundJob('notification', {
    databaseName: database.databaseName, userIds, url: '/dashboard/attendance',
    title: event.kind === 'force_quit' ? confirmed + (event.checkedOut ? ' · Clocked out' : '') :
      event.kind === 'quit' ? 'Desktop clock-out' :
      event.kind === 'offline' ? (event.platform === 'win32' ? 'Windows desktop signal lost' : 'Desktop connection lost') : message.title,
    message: label + ' ' + message.admin,
    data: { type: 'attendance', reason: 'desktop_' + event.kind, attendanceId: event.attendanceId },
  }, { id: 'desktop-' + event._id })
}

// Each channel is acknowledged separately. A mail outage must not duplicate
// admin inbox records or prevent them from being delivered.
export async function deliverDesktopIncident(database, id, now = new Date(), system) {
  const result = await withFirestoreLease(database, 'desktop-alert:' + id, { ttlMs: 180000 }, async () => {
    const event = await database.get('desktopincidents', id)
    if (!event?.retryAt || new Date(event.retryAt) > now) return 'skipped'
    const save = changes => database.mutate('desktopincidents', id, current => {
      const next = { ...current, ...changes }
      if (next.retryAt === null) delete next.retryAt
      return next
    })
    const user = await database.get('users', event.userId)
    if (!user || user.isActive === false || attendanceId(user.employeeId) !== event.employeeId) {
      await save({ retryAt: null, status: 'cancelled' })
      return 'skipped'
    }
    const employee = await database.get('employees', event.employeeId)
    const message = warning(event)
    let failed = false
    let temporaryRejection = false
    let smtpRetryAt
    let stage = 'admin-notification'
    if (!event.adminsQueuedAt) {
      try {
        await alertAdmins(database, event, message, employee)
        stage = 'admin-receipt'
        await save({ adminsQueuedAt: now })
      } catch (error) {
        reportDeliveryFailure(stage, error)
        failed = true
      }
    }
    if (!event.emailedAt) {
      // Keep admin dispatch independent. A skipped SMTP call is not a failed
      // attempt; defer the original incident instead of creating another one.
      if (system) {
        const pausedUntil = await reserveQueuedMail(system)
        if (pausedUntil) {
          const attempts = event.attempts + (failed ? 1 : 0)
          const expired = +now - +new Date(event.createdAt) >= 86400000
          const status = expired || attempts >= MAX_ATTEMPTS ? 'failed' : 'retry'
          const retryAt = failed ? new Date(+now + 60000 * 2 ** (attempts - 1)) : pausedUntil
          await save({ attempts, status, retryAt: status === 'retry' ? retryAt : null })
          return status
        }
      }
      try {
        stage = 'account-address'
        const to = warningAddress(user.email)
        if (!to) throw new Error('Missing account email')
        stage = 'cc-lookup'
        // Optional hierarchy data must never block the verified account's notice.
        const context = await desktopWarningContext(database, user, employee).catch(() => {
          console.warn('[DesktopWatchdog] Company lookup unavailable; sending direct only')
          return { cc: [] }
        })
        const { cc } = context
        const receipt = email => createHash('sha256').update(id + ':' + email).digest('hex')
        const accepted = new Set(event.mailReceipts || [])
        const alreadyAccepted = [to, ...cc].filter(address => accepted.has(receipt(address)))
        stage = 'smtp'
        // This job keeps its own retry schedule, so the mail outbox is not used.
        const result = await sendEmail({
          to, ...(cc.length ? { cc } : {}), alreadyAccepted, queue: false,
          ...desktopWarningEmail(event, message, context),
        })
        stage = 'mail-receipt'
        if (result?.rejected?.length) {
          reportDeliveryFailure('smtp-partial')
          for (const address of result.accepted || []) accepted.add(receipt(address.toLowerCase()))
          await save({ mailReceipts: [...accepted] })
          failed = true
        } else {
          await save({ emailedAt: now, mailReceipts: [] })
        }
      } catch (error) {
        const smtp = smtpStatus(stage, error)
        temporaryRejection = !failed && smtp !== null && smtp < 500
        if (temporaryRejection) smtpRetryAt = error.retryAt
        reportDeliveryFailure(stage, error)
        failed = true
      }
    }
    const attempts = event.attempts + 1
    const status = !failed ? 'sent' : attempts >= MAX_ATTEMPTS ? 'failed' : 'retry'
    // Allow a temporary SMTP rejection to clear, while keeping the same attempt
    // limit and the normal retry interval for outstanding admin notifications.
    const baseMinutes = temporaryRejection ? 5 : 1
    const delayMinutes = Math.min(60, baseMinutes * 2 ** (attempts - 1))
    const retryAt = new Date(+now + 60000 * delayMinutes)
    await save({ attempts, status, retryAt: status === 'retry' ? (smtpRetryAt > retryAt ? smtpRetryAt : retryAt) : null })
    return status
  })
  return result.acquired ? result.value : 'skipped'
}

export async function runDesktopWatchdog(database, now, deadline, system) {
  const counts = { offline: 0, sent: 0, retry: 0, failed: 0, errors: 0 }
  // Bounded batches. The oldest outstanding records come first next tick.
  async function processDue(collection, field, handle) {
    const { records } = await database.list(collection, {
      filters: [{ field, operator: '<=', value: now }],
      orderBy: [{ field, direction: 'asc' }], limit: 100,
    })
    for (let i = 0; i < records.length && Date.now() < deadline; i += 4) {
      await Promise.all(records.slice(i, i + 4).map(async record => {
        try {
          const status = await handle(record._id)
          if (status && Object.hasOwn(counts, status)) counts[status]++
        } catch { counts.errors++ }
      }))
    }
  }
  await processDue('desktopsessions', 'dueAt', async id => await expireDesktopSession(database, id, now) && 'offline')
  await processDue('desktopincidents', 'retryAt', id => deliverDesktopIncident(database, id, now, system))
  return counts
}
