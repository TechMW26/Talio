import { getCronAuthErrorResponse } from '@/lib/cronAuth'
import { getActiveCompanies, getSuperadminStore } from '@/lib/platform/firestoreSuperadmin.server'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { getCompanyEntitlements } from '@/lib/planEntitlements'
import { WATCHDOG_STORE } from '@/lib/services/desktopWatchdog.server'
import { runDesktopWatchdog } from '@/lib/services/desktopAlerts.server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(request) {
  const denied = getCronAuthErrorResponse(request, { allowLocalWithoutSecret: false })
  if (denied) return denied
  const now = new Date(), deadline = +now + 95000
  const totals = { tenants: 0, offline: 0, sent: 0, retry: 0, failed: 0, errors: 0 }
  const failures = { catalog: 0, deadline: 0, tenant: 0, records: 0 }
  try {
    const system = await getSuperadminStore()
    const companies = await getActiveCompanies(system)
    for (const company of companies) {
      if (Date.now() >= deadline) { totals.errors++; failures.deadline++; break }
      if (!company.isSetupComplete || !['active', 'trial'].includes(company.serviceStatus)) continue
      try {
        if (!getCompanyEntitlements(company).features.gpsAttendance) continue
        const database = await getFirestoreTenantDatabase(company.databaseName, WATCHDOG_STORE)
        const result = await runDesktopWatchdog(database, now, deadline, system)
        totals.tenants++
        failures.records += result.errors
        for (const key of Object.keys(result)) totals[key] += result[key]
      } catch { totals.errors++; failures.tenant++ }
    }
  } catch { totals.errors++; failures.catalog++ }
  const success = totals.errors === 0 && totals.failed === 0
  // Keep cron failures diagnosable without logging employee data or provider errors.
  if (!success || totals.retry) console.warn('[DesktopWatchdog] Incomplete sweep', { ...totals, failures })
  return Response.json({ success, ...totals }, { status: success ? 200 : 500 })
}
