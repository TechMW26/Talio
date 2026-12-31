import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { readClockReview } from '@/lib/services/desktopClockPolicy.server'
import { sendWatchdogLaunchNotice } from '@/lib/services/watchdogLaunchNotice.server'
import { deliverQueuedNotification } from '@/lib/notificationService'

jest.mock('@/lib/notificationService', () => ({ deliverQueuedNotification: jest.fn() }))

test('page through large organisations, excluding changed, exempt, stale and inactive accounts; deliver only once', async () => {
  const db = workflowStore()
  db.databaseName = 'talio_company_test'
  for (let i = 0; i < 28; i++) {
    const employee = { _id: 'e' + i, userId: 'u' + i, designation: 'Desk', status: i === 0 ? 'terminated' : 'active' }
    await db.create('employees', employee)
    await db.create('users', { _id: employee.userId, employeeId: i === 1 ? 'different' : employee._id, isActive: i !== 2 })
    const { scope } = await readClockReview(db, employee._id)
    await db.create('desktopclockreviews', {
      _id: employee._id, scope: i === 3 ? 'old' : scope, decision: i === 4 ? 'exception' : 'required',
      reviewedBy: i === 5 ? null : 'admin', revision: 'r',
    })
  }
  deliverQueuedNotification.mockImplementation(async ({ userIds }) => ({ successCount: userIds.length }))
  expect(await sendWatchdogLaunchNotice(db, Infinity)).toMatchObject({ recipients: 22, accepted: 22, done: true })
  expect(await sendWatchdogLaunchNotice(db, Infinity)).toBeNull()
  expect(deliverQueuedNotification).toHaveBeenCalledTimes(2)
  const users = deliverQueuedNotification.mock.calls.flatMap(([item]) => item.userIds)
  expect(users).toEqual(Array.from({ length: 22 }, (_, i) => 'u' + (i + 6)))
  expect(deliverQueuedNotification.mock.calls[0][0].message).not.toMatch(/marked absent/i)
})
