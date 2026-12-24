import { getAuthAndDatabase } from '@/lib/auth'
import { GET } from '@/app/api/users/route'
import { POST } from '@/app/api/attendance/face/route'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({}))
jest.mock('@/lib/companyFeatures.server', () => ({ checkTenantFeatureAccess: async () => ({ success: true }) }))
jest.mock('@/lib/security/rateLimiter', () => ({ rateLimit: async () => ({ allowed: true }) }))
jest.mock('@/lib/tenantContext', () => ({}))
jest.mock('@/lib/faceClock/workplaces.server', () => ({}))

test('only admins get user tags and no biometric payload is returned', async () => {
  const records = [{ _id: 'a', employeeId: 'one' }, { _id: 'b', employeeId: 'two' }, { _id: 'c' }]
  const database = {
    list: jest.fn(async () => ({ records })),
    getMany: async (name, ids) => ids.map(id => name === 'employees' ? { _id: id } :
      { _id: id, consentAt: new Date(), template: 'aa:bb:cc', userId: 'a' }),
  }
  const req = new Request('https://example.test/api/users')
  getAuthAndDatabase.mockResolvedValueOnce({ success: true, user: { role: 'employee' }, database })
  expect((await GET(req)).status).toBe(403)
  expect(database.list).not.toHaveBeenCalled()
  getAuthAndDatabase.mockResolvedValueOnce({ success: true, user: { role: 'admin' }, database })
  const { data } = await (await GET(req)).json()
  expect(data.map(user => user.faceDataStatus)).toEqual(['complete', 'incomplete', 'incomplete'])
  expect(JSON.stringify(data)).not.toMatch(/template|consentAt|aa:bb:cc/)
})

test('a disabled organisation can skip the prompt, but not enable enrollment via onboarding', async () => {
  getAuthAndDatabase.mockResolvedValue({ success: false, code: 'FEATURE_DISABLED', status: 403 })
  const post = action => POST(new Request('https://example.test/api/attendance/face', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }),
  }))
  expect(await (await post('onboarding')).json()).toEqual({ required: false })
  expect((await post('enroll')).status).toBe(403)
})
