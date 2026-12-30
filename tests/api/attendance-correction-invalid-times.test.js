import { memoryMongoDriver } from '../helpers/mongoDriver'
import { createMongoDatabase } from '@/lib/platform/mongoStore.server'
import { ATTENDANCE_DATABASE_OPTIONS } from '@/lib/platform/firestoreAttendance.server'
import { reviewAttendanceCorrection } from '@/lib/platform/firestoreAttendanceCorrections.server'
import { getStartOfDayInTimezone } from '@/lib/timezone'
jest.mock('@/lib/platform/firestoreBackgroundJobs.server', () => ({ enqueueBackgroundJob: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn(), getFirestoreSystemDatabase: jest.fn() }))
jest.mock('@/lib/pushNotification', () => ({ sendPushToUser: jest.fn() }))

const employeeId = '6957b35cbf0b9ea49ca507b3', userId = '6957b35cbf0b9ea49ca507b5', reviewerId = '6957b35cbf0b9ea49ca507b4', adminId = '6957b35cbf0b9ea49ca507b6'
const attendanceId = '6957b35cbf0b9ea49ca507b7', correctionId = '6957b35cbf0b9ea49ca507b8'
const admin = { _id: adminId, employeeId: reviewerId, role: 'admin' }

async function setup() {
  const database = createMongoDatabase({ ...memoryMongoDriver(), dataset: 'test-correction-times', databaseName: 'talio_company_correction_times', ...ATTENDANCE_DATABASE_OPTIONS })
  const date = getStartOfDayInTimezone('2026-09-17', 'Asia/Kolkata')
  await database.create('companysettings', { _id: 'settings', timezone: 'Asia/Kolkata', checkOutTime: '18:00', fullDayHours: 8, breakTimings: [] })
  await database.create('employees', { _id: employeeId, userId, status: 'active' })
  await database.create('employees', { _id: reviewerId, userId: adminId, status: 'active' })
  await database.create('users', { _id: adminId, employeeId: reviewerId, role: 'admin' })
  await database.create('attendances', { _id: attendanceId, employee: employeeId, date, status: 'absent' })
  // An older request saved before submit-time validation: Out 06:30 AM, In 10:00 AM on the same day.
  await database.create('attendancecorrections', {
    _id: correctionId, employee: employeeId, attendance: attendanceId, date, status: 'pending', reason: 'not able login talio in my phone',
    requestedCheckIn: new Date('2026-09-17T04:30:00Z'), requestedCheckOut: new Date('2026-09-17T01:00:00Z'), createdAt: new Date(), updatedAt: new Date(),
  })
  return database
}

test('approving a request with clock-out before clock-in explains why and changes nothing', async () => {
  const database = await setup()
  await expect(reviewAttendanceCorrection(database, admin, { correctionId, action: 'approve' }))
    .rejects.toMatchObject({ status: 400, message: expect.stringContaining('clock-out before clock-in') })
  expect((await database.get('attendancecorrections', correctionId)).status).toBe('pending')
  expect((await database.get('attendances', attendanceId)).status).toBe('absent')
})

test('the same request can still be rejected', async () => {
  const database = await setup()
  const result = await reviewAttendanceCorrection(database, admin, { correctionId, action: 'reject', reviewerComments: 'Wrong time' })
  expect(result.correction.status).toBe('rejected')
})

test('the regularisation page shows the server reason and blocks approving invalid times', () => {
  const source = require('fs').readFileSync('app/dashboard/team/regularisation/page.js', 'utf8')
  expect(source).toContain("toast.error((typeof err === 'string' ? err : err?.message) || 'Failed to update correction')")
  expect(source).toContain('isDisabled={hasInvalidTimes(correction)}')
  expect(source).toContain("Clock-out is before clock-in, so this can&apos;t be approved.")
})
