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
  try {
    const companies = await getActiveCompanies(await getSuperadminStore())
    for (const company of companies) {
      if (Date.now() >= deadline) { totals.errors++; break }
      if (!company.isSetupComplete || !['active', 'trial'].includes(company.serviceStatus)) continue
      try {
        if (!getCompanyEntitlements(company).features.gpsAttendance) continue
        const database = await getFirestoreTenantDatabase(company.databaseName, WATCHDOG_STORE)
        const result = await runDesktopWatchdog(database, now, deadline)
        totals.tenants++
        for (const key of Object.keys(result)) totals[key] += result[key]
      } catch { totals.errors++ }
    }
  } catch { totals.errors++ }
  const success = totals.errors === 0 && totals.failed === 0
  return Response.json({ success, ...totals }, { status: success ? 200 : 500 })
}
