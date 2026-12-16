import { getMiraPlanPolicy } from '@/lib/miraPlanQuota.server'
import { getTenantCompanyByDbName } from '@/lib/tenantContext'
jest.mock('@/lib/tenantContext', () => ({ getTenantCompanyByDbName: jest.fn() }))
afterEach(() => jest.useRealTimers())
test('trial spans New Year but expires exactly fourteen days after activation', async () => {
  getTenantCompanyByDbName.mockResolvedValue({ isActive: true, subscription: { plan: 'trial' },
    miraTokens: { policyVersion: 2, trialStart: '2026-12-25T12:00:00Z' } })
  jest.useFakeTimers()
  for (const [date, limit] of [['2026-12-25T11:59:59Z',0], ['2026-12-25T12:00:00Z',10], ['2027-01-01T00:00:00Z',10], ['2027-01-08T12:00:00Z',0]]) {
    jest.setSystemTime(new Date(date))
    await expect(getMiraPlanPolicy({ databaseName: 'tenant' })).resolves.toEqual({period: 'trial', limit})
  }
})
