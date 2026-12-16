import { PLAN_TEMPLATES, getFeaturesForPlan, mergeCompanyFeatures } from '@/lib/planFeatures'
import { applyCompanyPlan, getCompanyEntitlements } from '@/lib/planEntitlements'

const company = (plan, extra = {}) => ({ subscription: { plan }, ...extra })

test.each(Object.keys(PLAN_TEMPLATES))('%s resolves its seat, storage and Mira caps', plan => {
  const limits = getCompanyEntitlements(company(plan, { miraTokens: { policyVersion: 2 } }))
  expect(limits.maxUsers).toBe(PLAN_TEMPLATES[plan].maxUsers)
  expect(limits.maxStorageGB).toBe(PLAN_TEMPLATES[plan].maxStorageGB)
  expect(limits.miraTokensPerUser).toBe(PLAN_TEMPLATES[plan].miraTokensPerUser)
})
test('Budget is useful without unlocking premium hiring or AI', () => {
  expect(getFeaturesForPlan('budget')).toMatchObject({ teamChat: true, projects: true, expenses: true, employees: true, recruitment: false, miraAI: false })
})
test('forged flags and quotas cannot exceed a named tier', () => {
  const result = applyCompanyPlan({ subscription: { plan: 'budget', maxUsers: 9999, maxStorageGB: 9999 }, features: { miraAI: true, recruitment: true }, miraTokens: { perUserAllocation: 99999 } })
  expect(result.subscription).toMatchObject({ maxUsers: 50, maxStorageGB: 5 })
  expect(result.features).toMatchObject({ miraAI: false, recruitment: false })
  expect(result.miraTokens.perUserAllocation).toBe(0)
})
test('named tier defaults cannot be disabled by stale feature overrides', () => {
  expect(mergeCompanyFeatures({ teamChat: false }, 'budget').teamChat).toBe(true)
})
test('Custom allows negotiated caps and flags but not invalid values', () => {
  const custom = { subscription: { plan: 'custom', maxUsers: 300, maxStorageGB: 150 }, features: { miraAI: true }, miraTokens: { perUserAllocation: 500 } }
  expect(getCompanyEntitlements(custom)).toMatchObject({ maxUsers: 300, maxStorageGB: 150, miraTokensPerUser: 500 })
  expect(() => getCompanyEntitlements({ ...custom, miraTokens: { perUserAllocation: -1 } })).toThrow()
  expect(() => getCompanyEntitlements(company('invalid'))).toThrow()
})
test('switching tiers resets previous limits without touching customer records', () => {
  const result = applyCompanyPlan({ subscription: { plan: 'starter', maxUsers: 500 }, unrelated: 'preserved' }, { reset: true })
  expect(result.subscription.maxUsers).toBe(100)
  expect(result.miraTokens.perUserAllocation).toBe(30)
  expect(result.unrelated).toBe('preserved')
})
test.each(['starter', 'professional'])('existing %s commitments survive reads and ordinary admin saves', plan => {
  for (const miraTokens of [undefined, { perUserAllocation: 100 }]) {
    expect(applyCompanyPlan(company(plan, { miraTokens })).miraTokens.perUserAllocation).toBe(100)
  }
})
test.each(['enterprise', 'custom'])('new %s contracts use monthly INR per seat, not an arbitrary token value', plan => {
  const entitlement = miraTokens => getCompanyEntitlements(company(plan, { miraTokens: { policyVersion: 2, perUserAllocation: 9999, ...miraTokens } })).miraTokensPerUser
  expect(entitlement({ netMonthlySeatInr: 370 })).toBe(50)
  expect(entitlement({ netMonthlySeatInr: 369.99 })).toBe(45)
  expect(entitlement({})).toBe(0)
  expect(() => entitlement({ netMonthlySeatInr: -1 })).toThrow()
  expect(getCompanyEntitlements(company(plan, { miraTokens: { perUserAllocation: 100 } })).miraTokensPerUser).toBe(100)
})
test('Enterprise supports a quoted capacity above 500 without making storage unlimited', () => {
  const result = applyCompanyPlan({ subscription: { plan: 'enterprise', maxUsers: 1500, maxStorageGB: 9999 } })
  expect(result.subscription).toMatchObject({ maxUsers: 1500, maxStorageGB: 100 })
  expect(getCompanyEntitlements(company('enterprise')).maxUsers).toBe(500)
})
