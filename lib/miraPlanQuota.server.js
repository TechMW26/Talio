import { getTenantCompanyByDbName } from './tenantContext'
import { getCompanyEntitlements } from './planEntitlements'

export async function getMiraPlanPolicy(database, userId) {
  if (!database?.databaseName) throw Object.assign(new Error('Verified tenant required for Mira allowance'), { status: 403 })
  const id = userId ? String(userId) : null
  // Grants are server-managed, separate from user-editable profiles and monthly usage.
  const [company, grant] = await Promise.all([
    getTenantCompanyByDbName(database.databaseName),
    id ? database.get('miracreditgrants', id) : null,
  ])
  if (!company?.isActive) throw Object.assign(new Error('Company is unavailable'), { status: 403 })
  const limit = getCompanyEntitlements(company).miraTokensPerUser
  if (company.subscription?.plan === 'trial' && company.miraTokens?.policyVersion === 2) {
    const start = new Date(company.miraTokens.trialStart).getTime()
    const now = Date.now()
    const end = Math.min(start + 14 * 86400000, company.subscription.endDate ? new Date(company.subscription.endDate).getTime() : Infinity)
    return { period: 'trial', limit: now >= start && now < end ? limit : 0 }
  }
  const unlimited = limit > 0 && company.subscription?.plan !== 'trial' && id &&
    grant?._id === id && grant.user === id && grant.databaseName === database.databaseName &&
    grant.product === 'talio' && grant.unlimited === true && !grant.revokedAt
  return { period: 'monthly', limit, ...(unlimited ? { unlimited: true } : {}) }
}
