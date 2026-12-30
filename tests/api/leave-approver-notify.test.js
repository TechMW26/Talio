jest.mock('next/server', () => ({ NextResponse: { json: (body, init = {}) => ({ body, status: init.status || 200 }) } }))
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/cache', () => ({ buildCachePattern: jest.fn(), clearCachePattern: jest.fn(async () => {}) }))
jest.mock('@/lib/eventBus', () => ({ emitEvent: jest.fn(), EVENTS: {} }))
jest.mock('@/lib/notificationService', () => ({ sendLeaveApprovedNotification: jest.fn(), sendLeaveRejectedNotification: jest.fn(), sendLeaveRequestNotification: jest.fn() }))
jest.mock('@/lib/leaveRequests.server', () => ({
  LEAVE_STORE_OPTIONS: {}, listLeaveRequests: jest.fn(), transitionLeaveRequest: jest.fn(), populateLeaves: jest.fn(),
  submitLeaveRequest: jest.fn(), canApproveLeave: jest.fn(user => user.canApprove),
}))
jest.mock('@/lib/platform/firestoreQueries.server', () => ({ collectFirestorePages: jest.fn() }))
jest.mock('@/lib/actionableNotifications', () => ({ createLeaveApprovalNotification: jest.fn(async () => ({})), dismissNotificationsForReference: jest.fn(async () => ({})) }))
jest.mock('@/lib/actionableNotificationStore.server', () => ({ getActionableDatabase: jest.fn(() => 'actionable-db') }))
import { getAuthAndDatabase } from '@/lib/auth'
import { handleLeaveRequest } from '@/lib/leaveApi.server'
import { populateLeaves, submitLeaveRequest, transitionLeaveRequest } from '@/lib/leaveRequests.server'
import { collectFirestorePages } from '@/lib/platform/firestoreQueries.server'
import { createLeaveApprovalNotification, dismissNotificationsForReference } from '@/lib/actionableNotifications'
import { sendLeaveRequestNotification } from '@/lib/notificationService'

const record = { _id: 'l1', employee: 'e1', status: 'pending', startDate: '2026-12-30', endDate: '2026-12-31', numberOfDays: 2, reason: 'Family' }
const database = {
  get: jest.fn(async (collection, id) => collection === 'employees' ? { _id: id, department: 'd1' } : { _id: id }),
  list: jest.fn(async () => ({ records: [{ _id: 'applicant' }] })),
}
beforeEach(() => {
  jest.clearAllMocks()
  getAuthAndDatabase.mockResolvedValue({ success: true, database, user: { _id: 'applicant' }, tenant: { databaseName: 'talio_company_test' } })
  populateLeaves.mockResolvedValue([{ employee: { firstName: 'Prachi', lastName: 'Rawat' }, leaveType: { name: 'Casual Leave' } }])
  collectFirestorePages.mockResolvedValue([
    { _id: 'pinky', role: 'admin', canApprove: true },
    { _id: 'manager', role: 'manager', canApprove: true },
    { _id: 'other-manager', role: 'manager', canApprove: false },
    { _id: 'staff', role: 'employee', canApprove: true },
    { _id: 'applicant', role: 'hr', canApprove: true },
  ])
})

test('a new leave request reaches every approver with Approve/Reject, never the applicant', async () => {
  submitLeaveRequest.mockResolvedValue(record)
  const response = await handleLeaveRequest({ method: 'POST', url: 'https://app.talio.in/api/leave', json: async () => ({}) })
  expect(response.status).toBe(201)
  expect(createLeaveApprovalNotification.mock.calls.map(call => call[1].targetUserId)).toEqual(['pinky', 'manager'])
  expect(createLeaveApprovalNotification).toHaveBeenCalledWith('actionable-db', expect.objectContaining({ leaveId: 'l1', employeeName: 'Prachi Rawat', leaveType: 'Casual Leave', days: 2 }))
  expect(sendLeaveRequestNotification).toHaveBeenCalledWith(expect.objectContaining({ approverIds: ['pinky', 'manager'], startDate: '2026-12-30', endDate: '2026-12-31' }))
  expect(dismissNotificationsForReference).not.toHaveBeenCalled()
})

test('a notification failure never fails the leave request', async () => {
  submitLeaveRequest.mockResolvedValue(record)
  collectFirestorePages.mockRejectedValueOnce(new Error('offline'))
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  const response = await handleLeaveRequest({ method: 'POST', url: 'https://app.talio.in/api/leave', json: async () => ({}) })
  expect(response.status).toBe(201)
  log.mockRestore()
})

test('a decision clears pending approval cards and sends no new request notice', async () => {
  transitionLeaveRequest.mockResolvedValue({ ...record, status: 'approved' })
  const response = await handleLeaveRequest({ method: 'PUT', url: 'https://app.talio.in/api/leave/l1', json: async () => ({ status: 'approved' }) }, { params: Promise.resolve({ id: 'l1' }) })
  expect(response.status).toBe(200)
  expect(dismissNotificationsForReference).toHaveBeenCalledWith('actionable-db', 'Leave', 'l1')
  expect(createLeaveApprovalNotification).not.toHaveBeenCalled()
})
