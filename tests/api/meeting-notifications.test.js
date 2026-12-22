import { workflowStore } from '../helpers/firestoreWorkflowStore'
import { deliverMeetingInvitations } from '@/lib/meetings/delivery.server'
import { respondToMeeting, scheduleMeeting, updateMeeting } from '@/lib/meetings/store.server'
import { processNotificationSchedules } from '@/lib/scheduledNotifications.server'
import { sendMeetingInviteEmail } from '@/lib/mailer'
import { sendNotificationToUser } from '@/lib/firebaseNotification'

jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))
jest.mock('@/lib/platform/firestoreBackgroundJobs.server', () => ({ enqueueBackgroundJob: jest.fn() }))
jest.mock('@/lib/firebaseNotification', () => ({ sendNotificationToUser: jest.fn().mockResolvedValue({ success: true }) }))
jest.mock('@/lib/mailer', () => ({ sendMeetingInviteEmail: jest.fn() }))
jest.mock('@/lib/eventBus', () => ({ emitSidebarCountsUpdated: jest.fn().mockResolvedValue(undefined) }))

const host = { _id: 'host', userId: 'h', firstName: 'Host', email: 'host@example.test' }
const guest = { _id: 'guest', userId: 'g', firstName: 'Guest', email: 'guest@example.test' }
const start = new Date('2099-03-10T12:00:00Z')
const at = minutes => new Date(+start + minutes * 60000)
const input = { title: 'Planning', type: 'online', scheduledStart: start.toISOString(), scheduledEnd: at(60).toISOString(), inviteeIds: ['host', 'guest', 'guest'] }
const base = {
  _id: 'm1', ...input, scheduledStart: start, scheduledEnd: at(60), organizer: 'host', status: 'scheduled',
  invitees: [{ employee: 'guest', status: 'pending' }], createdAt: at(-120),
}
function store(meetings = []) {
  return Object.assign(workflowStore({
    employees: [host, guest], meetings,
    users: [host, guest].map(employee => ({ _id: employee.userId, employeeId: employee._id, isActive: true })),
  }), { databaseName: 'talio_company_test' })
}

beforeEach(() => jest.clearAllMocks())
afterEach(() => { delete global.io })

test.each([1, 12])('%i dates: one invitation, push and socket refresh per recipient, even on delivery replay', async count => {
  const db = store()
  const emit = jest.fn()
  global.io = { to: () => ({ emit }) }
  const dates = Array.from({ length: count }, (_, i) => ({
    ...base, _id: 'm' + i, scheduledStart: at(i * 1440), scheduledEnd: at(i * 1440 + 60),
    isRecurring: count > 1, recurrence: { seriesId: 'm0' },
  }))
  await Promise.all([deliverMeetingInvitations(db, dates, host), deliverMeetingInvitations(db, [...dates].reverse(), host)])
  expect(await db.count('actionablenotifications')).toBe(1)
  expect(await db.count('notifications')).toBe(0)
  expect(sendNotificationToUser).toHaveBeenCalledTimes(1)
  expect(sendNotificationToUser).toHaveBeenCalledWith(expect.objectContaining({ _id: 'g' }), expect.anything(), expect.objectContaining({ meetingId: 'm0', tag: 'meeting-invite-m0' }))
  expect(sendMeetingInviteEmail).toHaveBeenCalledTimes(2)
  expect(emit.mock.calls.filter(([event]) => event === 'meeting-invite')).toHaveLength(1)
  expect(emit.mock.calls.filter(([event]) => event === 'actionable-notification')).toHaveLength(1)
})

test('same request key cannot schedule different data or leak another organizer’s meeting', async () => {
  const db = store()
  const result = await scheduleMeeting(db, input, host, 'form1')
  await expect(scheduleMeeting(db, { ...input, title: 'Changed' }, host, 'form1')).rejects.toMatchObject({ status: 409 })
  const other = await scheduleMeeting(db, input, guest, 'form1')
  expect(other.meetings[0]._id).not.toBe(result.meetings[0]._id)
  expect(result.meetings[0].invitees).toHaveLength(1)
})

test('duplicate responses do not generate a second organizer alert, but a changed RSVP does', async () => {
  const db = store([base])
  const respond = action => respondToMeeting(db, 'm1', guest, 'g', action)
  const replies = await Promise.all([respond('declined'), respond('rejected')])
  expect(replies.filter(row => row.responseChanged)).toHaveLength(1)
  expect((await respond('accepted')).responseChanged).toBe(true)
})

test('organizers get one group push during a burst but every RSVP is saved', async () => {
  const people = ['guest', 'second', 'third']
  const db = store([{ ...base, invitees: people.map(employee => ({ employee, status: 'pending' })) }])
  const replies = await Promise.all(people.map(id => respondToMeeting(db, 'm1', { _id: id }, id, 'accepted')))
  expect(replies.filter(row => row.notifyOrganizer)).toHaveLength(1)
  expect((await db.get('meetings', 'm1')).invitees.every(row => row.status === 'accepted')).toBe(true)
  await db.mutate('meetings', 'm1', row => ({ ...row, lastResponsePushAt: new Date(Date.now() - 301000) }))
  expect((await respondToMeeting(db, 'm1', guest, 'g', 'maybe')).notifyOrganizer).toBe(true)
})

test('a late or concurrent schedule run collapses due reminders and respects declines', async () => {
  const db = store([{ ...base, invitees: [{ employee: 'guest', status: 'rejected' }],
    reminders: ['30min', '30min', '1hour', '15min'].map(type => ({ type })) }])
  const enqueue = jest.fn()
  const run = minutes => processNotificationSchedules(db, at(minutes), { enqueue })
  await Promise.all([run(-22), run(-22)])
  await run(-21)
  expect(enqueue).toHaveBeenCalledTimes(1)
  expect(enqueue.mock.calls[0][1]).toMatchObject({ userIds: ['h'], data: { reminderType: '30min' } })
  await updateMeeting(db, 'm1', host, { scheduledEnd: at(90) })
  await run(-18)
  expect(enqueue).toHaveBeenCalledTimes(1)
  await run(-15)
  expect(enqueue).toHaveBeenCalledTimes(2)
  expect(enqueue.mock.calls[1][1].data.reminderType).toBe('15min')
})

test('never sends catch-up alerts immediately after scheduling or after start', async () => {
  const db = store([{ ...base, createdAt: at(-8) }, { ...base, _id: 'm2', rescheduledAt: at(-6) }])
  const enqueue = jest.fn()
  await processNotificationSchedules(db, at(-5), { enqueue })
  await db.create('meetings', { ...base, _id: 'm3' })
  await processNotificationSchedules(db, at(2), { enqueue })
  expect(enqueue).not.toHaveBeenCalled()
})
