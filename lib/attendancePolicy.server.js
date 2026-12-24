import { resolveWorkingDays } from '@/lib/officeHours'
import { getTimezone } from '@/lib/timezone'

// Company settings are overrides, not a replacement for the entire tenant policy.
export function attendancePolicy(defaults, company) {
  const hours = company?.workingHours || {}
  const breaks = company?.breakTimings ?? defaults.breakTimings
  return {
    ...defaults,
    timezone: getTimezone(company?.timezone || hours.timezone || defaults.timezone),
    workingDays: resolveWorkingDays(hours.workingDays, defaults.workingDays),
    checkInTime: hours.checkInTime || defaults.checkInTime || '09:00',
    checkOutTime: hours.checkOutTime || defaults.checkOutTime || '18:00',
    lateThreshold: hours.lateThresholdMinutes ?? defaults.lateThreshold ?? 15,
    absentThresholdMinutes: hours.absentThresholdMinutes ?? defaults.absentThresholdMinutes ?? 60,
    fullDayHours: hours.fullDayHours ?? defaults.fullDayHours ?? 8,
    halfDayHours: hours.halfDayHours ?? defaults.halfDayHours ?? 4,
    breakTimings: Array.isArray(breaks) ? breaks : breaks?.enabled && Array.isArray(breaks.breaks) ? breaks.breaks : [],
    geofence: { ...defaults.geofence, ...company?.geofence },
  }
}

export async function attendanceDefaults(db) {
  return (await db.list('companysettings', { limit: 1 })).records[0] || {}
}

export async function resolveWorkplace(db, employee, companyLink) {
  const [defaults, candidates] = await Promise.all([
    attendanceDefaults(db),
    companyLink ? null : db.list('companies', { limit: 2 }),
  ])
  const companies = candidates?.records || []
  const company = companyLink ? employee.company : companies.length === 1 && !candidates.nextCursor ? companies[0] : null
  const ambiguous = companyLink ? !company : companies.length > 1 || !!candidates?.nextCursor
  return { company, invalid: ambiguous || company?.isActive === false, settings: attendancePolicy(defaults, company) }
}
