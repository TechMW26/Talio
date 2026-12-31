import { withFirestoreLease } from '@/lib/platform/firestoreLease.server'
import { attendanceId } from '@/lib/platform/firestoreAttendance.server'
import { requiredDesktopReview } from './desktopClockPolicy.server'

const jobId = 'desktop-watchdog-launch-20261231'
const collection = 'desktopnotices'
const message = 'Keep Talio Desktop open. On Windows, connect Watchdog in System Information before clock-in. Closing your last desktop during a shift clocks you out. Ask HR to review any gaps this month.'

// One time, not a monthly reminder. Checkpoint only after a whole page.
// The existing notification service claims each employee's push by jobId,
// so replaying a page after a timeout cannot send a second notification.
export async function sendWatchdogLaunchNotice(database, deadline) {
  const prior = await database.get(collection, jobId)
  if (prior?.done) return null
  const result = await withFirestoreLease(database, jobId, { ttlMs: 130000 }, async () => {
    let progress = await database.get(collection, jobId)
    if (progress?.done) return null
    while (Date.now() + 10000 < deadline) {
      const page = await database.list('desktopclockreviews', { limit: 20, cursor: progress?.cursor })
      const ids = []
      for (const review of page.records) {
        if (review.decision !== 'required') continue
        const employee = await database.get('employees', review._id)
        if (!employee?.userId || !['active', 'probation', 'on_leave'].includes(employee.status)) continue
        const user = await database.get('users', attendanceId(employee.userId))
        if (!user?.isActive || attendanceId(user.employeeId) !== employee._id) continue
        if (await requiredDesktopReview(database, employee)) ids.push(user._id)
      }
      const totals = { ...progress, _id: jobId, cursor: page.nextCursor || null, done: !page.nextCursor,
        recipients: (progress?.recipients || 0) + ids.length, accepted: progress?.accepted || 0 }
      if (ids.length) {
        const { deliverQueuedNotification } = await import('@/lib/notificationService')
        const delivery = await deliverQueuedNotification({ databaseName: database.databaseName, jobId, userIds: ids,
          title: 'Desktop required for attendance', message, data: { type: 'attendance', reason: jobId }, url: '/dashboard/app-info' })
        totals.accepted += delivery.successCount
      }
      if (progress) await database.mutate(collection, jobId, () => totals)
      else await database.create(collection, totals)
      progress = totals
      console.info('[WatchdogLaunch]', JSON.stringify({ recipients: ids.length, accepted: totals.accepted, total: totals.recipients, done: totals.done }))
      if (totals.done) break
    }
    return progress
  })
  return result.value
}
