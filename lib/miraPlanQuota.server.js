import { getTenantCompanyByDbName } from './tenantContext'
import { getCompanyEntitlements } from './planEntitlements'

export async function getMiraPlanLimit(database) {
  if (!database?.databaseName) throw Object.assign(new Error('Verified tenant required for Mira allowance'), { status: 403 })
  const company = await getTenantCompanyByDbName(database.databaseName)
  if (!company?.isActive) throw Object.assign(new Error('Company is unavailable'), { status: 403 })
  return getCompanyEntitlements(company).miraTokensPerUser
}
