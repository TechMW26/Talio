import { PLAN_TEMPLATES, mergeCompanyFeatures } from './planFeatures'

const invalid = message => { throw Object.assign(new Error(message), { status: 400, code: 'INVALID_PLAN_LIMIT' }) }
export function quotedMiraCredits(price = 0) {
  if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(Math.round(price * 100))) invalid('Enter a valid net monthly INR price per seat')
  // In paise: 25% of net seat revenue; 185 paise per credit, blocks of five.
  return 5 * Math.floor(Math.round(price * 100) / (4 * 185 * 5))
}
export function getCompanyEntitlements(company) {
  // Older imported companies without a tier keep their explicit Custom caps.
  const plan = company?.subscription?.plan || 'custom'
  const template = PLAN_TEMPLATES[plan]
  if (!template) invalid('Select a valid subscription plan')
  const custom = plan === 'custom'
  const bounded = (value, fallback, minimum, configurable = custom) => {
    const limit = value ?? fallback
    if (!Number.isSafeInteger(limit) || limit < minimum) invalid('Plan limits must be whole, non-negative numbers')
    return configurable ? limit : fallback
  }
  const features = mergeCompanyFeatures(company.features, plan)
  const configurableMira = custom || plan === 'enterprise'
  const currentPolicy = company.miraTokens?.policyVersion === 2
  const legacy = { starter: 100, professional: 100, trial: 50 }
  const allocation = configurableMira
    ? currentPolicy ? quotedMiraCredits(company.miraTokens?.netMonthlySeatInr) : company.miraTokens?.perUserAllocation ?? template.miraTokensPerUser
    : currentPolicy ? template.miraTokensPerUser : legacy[plan] ?? template.miraTokensPerUser
  if (!Number.isSafeInteger(allocation) || allocation < 0) invalid('Mira allocation must be a non-negative whole number')
  return { plan, features, maxUsers: bounded(company.subscription?.maxUsers, template.maxUsers, 1, custom || plan === 'enterprise'),
    maxStorageGB: bounded(company.subscription?.maxStorageGB, template.maxStorageGB, 0),
    miraTokensPerUser: features.miraAI ? allocation : 0 }
}

// Use on both POST and PATCH. A plan-only request must not retain the previous
// tier's limits or flags. This also defeats forged oversized named-plan limits.
export function applyCompanyPlan(company, { reset = false } = {}) {
  const plan = company.subscription?.plan || 'custom'
  const template = PLAN_TEMPLATES[plan]
  if (!template) invalid('Select a valid subscription plan')
  const next = reset ? { ...company, subscription: { ...company.subscription, maxUsers: template.maxUsers, maxStorageGB: template.maxStorageGB },
    features: mergeCompanyFeatures(null, plan), miraTokens: { policyVersion: 2, ...(plan === 'trial' ? { trialStart: new Date().toISOString() } : {}) } } : company
  const limits = getCompanyEntitlements(next)
  return { ...next, features: limits.features,
    subscription: { ...next.subscription, plan, maxUsers: limits.maxUsers, maxStorageGB: limits.maxStorageGB },
    miraTokens: { ...next.miraTokens, perUserAllocation: limits.miraTokensPerUser, allocationNote: plan === 'trial' && next.miraTokens?.policyVersion === 2 ? 'Per user for the entire 14-day trial' : 'Monthly per-user allowance' } }
}
