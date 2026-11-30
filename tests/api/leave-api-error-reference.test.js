jest.mock('next/server', () => ({ NextResponse: { json: (body, init = {}) => ({ body, status: init.status || 200 }) } }))
jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn(async () => ({ success: true, database: {}, user: { _id: 'u1' }, tenant: { databaseName: 'talio_company_test' } })) }))
jest.mock('@/lib/cache', () => ({ buildCachePattern: jest.fn(), clearCachePattern: jest.fn(async () => {}) }))
jest.mock('@/lib/eventBus', () => ({ emitEvent: jest.fn(), EVENTS: {} }))
jest.mock('@/lib/notificationService', () => ({ sendLeaveApprovedNotification: jest.fn(), sendLeaveRejectedNotification: jest.fn() }))
jest.mock('@/lib/leaveRequests.server', () => ({
  LEAVE_STORE_OPTIONS: {}, listLeaveRequests: jest.fn(), transitionLeaveRequest: jest.fn(), populateLeaves: jest.fn(),
  submitLeaveRequest: jest.fn(),
}))
import { handleLeaveRequest } from '@/lib/leaveApi.server'
import { submitLeaveRequest } from '@/lib/leaveRequests.server'

const post = () => handleLeaveRequest({ method: 'POST', url: 'https://app.talio.in/api/leave', json: async () => ({}) })

describe('leave API errors', () => {
  test('an unexpected failure is logged and the user gets a code to share', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    submitLeaveRequest.mockRejectedValueOnce(new Error('database exploded'))
    const response = await post()
    expect(response.status).toBe(500)
    expect(response.body.ref).toMatch(/^[0-9A-F]{6}$/)
    expect(response.body.message).toContain(response.body.ref)
    expect(log).toHaveBeenCalledWith(expect.stringContaining(response.body.ref), expect.any(Error))
    log.mockRestore()
  })

  test('a known validation message is still shown as it is', async () => {
    submitLeaveRequest.mockRejectedValueOnce(Object.assign(new Error('Casual Leave is locked until 07 Dec 2026.'), { status: 400 }))
    const response = await post()
    expect(response).toEqual({ status: 400, body: { success: false, message: 'Casual Leave is locked until 07 Dec 2026.' } })
  })
})
