import admin from 'firebase-admin'
import { memoryMongoDriver } from '../helpers/mongoDriver'
import { createMongoDatabase } from '@/lib/platform/mongoStore.server'
import { ATTENDANCE_DATABASE_OPTIONS } from '@/lib/platform/firestoreAttendance.server'
import { getFirestoreTenantDatabase, getFirestoreSystemDatabase } from '@/lib/platform/firestoreApplication.server'
import { enqueueBackgroundJob } from '@/lib/platform/firestoreBackgroundJobs.server'
import { processBreakReminders } from '@/lib/attendanceNotificationScheduler'
import { deliverQueuedNotification } from '@/lib/notificationService'
import { generateSmartContent } from '@/lib/promptEngine'
import { GET } from '@/app/api/cron/break-reminders/route'

jest.mock('firebase-admin', () => ({ apps: [{ name: 'talio-fcm' }], messaging: jest.fn() }))
jest.mock('@/lib/pusherServer', () => ({ getPusherServer: () => ({ trigger: jest.fn() }) }))
jest.mock('@/lib/platform/firestoreBackgroundJobs.server', () => ({ enqueueBackgroundJob: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn(), getFirestoreSystemDatabase: jest.fn() }))
jest.mock('@/lib/promptEngine', () => ({ generateSmartContent: jest.fn() }))
jest.mock('@/lib/cronAuth', () => ({ getCronAuthErrorResponse: req => req.headers.get('authorization') === 'fixture' ? null : Response.json({}, { status: 401 }) }))

const now = new Date('2026-12-24T07:30:00Z')
const lunch = { days: ['thursday'], name: 'Lunch Break', isActive: true, startTime: '12:58', endTime: '14:00' }
const settings = { workingDays: ['thursday'], timezone: 'Asia/Kolkata', breakTimings: [lunch] }
let db
const run = (overrides = {}, date = now) => processBreakReminders(db, { ...settings, ...overrides }, { company: 'studio' }, date)
beforeEach(async () => {
  jest.clearAllMocks()
  jest.useFakeTimers({ now })
  db = createMongoDatabase({ ...memoryMongoDriver(), dataset: 'fixture-breaks', databaseName: 'talio_company_fictional', ...ATTENDANCE_DATABASE_OPTIONS })
  getFirestoreTenantDatabase.mockResolvedValue(db)
  await db.create('employees', { _id: 'emp', status: 'active', userId: 'user', company: 'studio' })
  await db.create('users', { _id: 'user', isActive: true, employeeId: 'emp', fcmTokens: [{ device: 'android', token: 'fixture-android' }, { device: 'ios', token: 'fixture-ios' }] })
  await db.create('attendances', { _id: 'shift', employee: 'emp', date: now, checkIn: new Date(+now - 3600000), status: 'in-progress' })
  generateSmartContent.mockResolvedValue('Forks up! Let your screen take a nap.')
})
afterEach(() => jest.useRealTimers())

test('lunch queues an inbox item and a single native multicast even on replay', async () => {
  const multicast = jest.fn(async () => ({ successCount: 2, failureCount: 0, responses: [{ success: true }, { success: true }] }))
  admin.messaging.mockReturnValue({ sendEachForMulticast: multicast })
  expect(await run()).toEqual([{ type: 'break-start', sent: 1 }])
  const [kind, payload, { id }] = enqueueBackgroundJob.mock.calls[0]
  expect(kind).toBe('notification')
  expect(payload.data).toMatchObject({ type: 'attendance', breakKind: 'lunch' })
  expect(payload.userIds).toEqual(['user'])
  expect(generateSmartContent.mock.calls[0][0]).toBe('Lunch break is starting.')
  await run({}, new Date(+now + 30000))
  expect(enqueueBackgroundJob.mock.calls[1][2].id).toBe(id)
  await deliverQueuedNotification({ ...payload, jobId: id })
  await deliverQueuedNotification({ ...payload, jobId: id })
  expect(await db.count('notifications')).toBe(1)
  expect(multicast).toHaveBeenCalledTimes(1)
  expect(multicast.mock.calls[0][0]).toMatchObject({
    tokens: ['fixture-android', 'fixture-ios'],
    notification: { body: 'Forks up! Let your screen take a nap.' },
    android: { notification: { channelId: 'talio_notifications' } },
    apns: { payload: { aps: { alert: { body: payload.message } } } },
  })
})

test('regular breaks use fallback on timeout; two same-named slots are distinct', async () => {
  generateSmartContent.mockRejectedValue(new Error('timeout'))
  for (const startTime of ['12:58', '13:30']) {
    await run({ breakTimings: [{ ...lunch, startTime, name: 'Tea' }] }, startTime === '12:58' ? now : new Date(+now + 1800000))
  }
  expect(enqueueBackgroundJob.mock.calls[0][1].message).toContain('stretch')
  expect(enqueueBackgroundJob.mock.calls[0][2].id).not.toBe(enqueueBackgroundJob.mock.calls[1][2].id)
})

test('respects day, schedule, company, preferences, leave and closed shifts', async () => {
  await run({ workingDays: ['friday'] })
  await run({ notifications: { pushNotifications: false } })
  await run({ breakTimings: [{ ...lunch, isActive: false }] })
  await run({}, new Date(+now + 5 * 60000))
  await processBreakReminders(db, settings, { company: 'other' }, now)
  await db.mutate('users', 'user', u => ({ ...u, notificationPreferences: { attendance: false } }))
  await run()
  await db.mutate('users', 'user', u => ({ ...u, notificationPreferences: {} }))
  await db.create('leaves', { _id: 'leave', status: 'approved', employee: 'emp', startDate: now, endDate: now })
  await run()
  await db.mutate('leaves', 'leave', l => ({ ...l, status: 'cancelled' }))
  await db.mutate('attendances', 'shift', a => ({ ...a, checkOut: now }))
  await run()
  expect(generateSmartContent).not.toHaveBeenCalled()
  expect(enqueueBackgroundJob).not.toHaveBeenCalled()
})

test('protected cron uses subcompany time and never changes attendance', async () => {
  const req = headers => new Request('https://fictional.invalid/api/cron/break-reminders', { headers })
  expect((await GET(req({}))).status).toBe(401)
  getFirestoreSystemDatabase.mockResolvedValue({ list: async () => ({ records: [{ isSetupComplete: true, serviceStatus: 'active', databaseName: db.databaseName }] }) })
  await db.create('companies', { _id: 'studio', timezone: settings.timezone, breakTimings: settings.breakTimings, workingHours: { workingDays: settings.workingDays } })
  const shift = await db.get('attendances', 'shift')
  expect(await (await GET(req({ authorization: 'fixture' }))).json()).toMatchObject({ success: true, queued: 1 })
  expect(await db.get('attendances', 'shift')).toEqual(shift)
})
