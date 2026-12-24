import { attendanceDefaults, attendancePolicy } from '@/lib/attendancePolicy.server'
import { listActiveGeofenceLocations, locationAppliesToCompany } from '@/lib/geofencing'
import { listAttendanceRecords } from '@/lib/platform/firestoreAttendance.server'

export async function clockTimezone(db) {
  const [defaults, { records, nextCursor }] = await Promise.all([
    attendanceDefaults(db), db.list('companies', { limit: 2 }),
  ])
  const single = !nextCursor && records.length === 1 && records[0].isActive !== false
  return attendancePolicy(defaults, single ? records[0] : null).timezone
}

// Admin preview only. Never export coordinates, employee IDs or department lists.
export async function clockWorkplaces(db, tenant) {
  const [defaults, companies, sites] = await Promise.all([
    attendanceDefaults(db), listAttendanceRecords(db, 'companies'), listActiveGeofenceLocations(db),
  ])
  const active = companies.length ? companies.filter(c => c.isActive !== false) : [null]
  const workplaces = active.map(company => {
    const policy = attendancePolicy(defaults, company)
    return {
      name: company?.name || tenant.companyName || tenant.companySlug,
      timezone: policy.timezone, workingDays: policy.workingDays,
      start: policy.checkInTime, end: policy.checkOutTime, grace: policy.lateThreshold,
      mode: policy.geofence.enabled !== true ? 'Off' : policy.geofence.strictMode ? 'Strict' : 'Warn',
      sites: sites.filter(site => locationAppliesToCompany(site, company?._id)).map(site => ({
        name: site.name, radius: site.radius || 100,
        shared: site.scope === 'organisation' || !site.company,
        restricted: !!(site.allowedEmployees?.length || site.allowedDepartments?.length),
        strict: site.strictMode === true,
      })),
    }
  })
  return { workplaces, assignmentRequired: companies.length > 1 }
}
