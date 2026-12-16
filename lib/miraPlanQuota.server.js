import { getTenantCompanyByDbName } from './tenantContext'
import { getCompanyEntitlements } from './planEntitlements'

export async function getMiraPlanPolicy(database) {
  if (!database?.databaseName) throw Object.assign(new Error('Verified tenant required for Mira allowance'), { status: 403 })
  const company = await getTenantCompanyByDbName(database.databaseName)
  if (!company?.isActive) throw Object.assign(new Error('Company is unavailable'), { status: 403 })
  const limit = getCompanyEntitlements(company).miraTokensPerUser
  if (company.subscription?.plan === 'trial' && company.miraTokens?.policyVersion === 2) {
    const start = new Date(company.miraTokens.trialStart).getTime()
    const now = Date.now()
    const end = Math.min(start + 14 * 86400000, company.subscription.endDate ? new Date(company.subscription.endDate).getTime() : Infinity)
    return { period: 'trial', limit: now >= start && now < end ? limit : 0 }
  }
  return { period: 'monthly', limit }
}
