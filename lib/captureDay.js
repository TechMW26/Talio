import { getStartOfDayInTimezone, getEndOfDayInTimezone } from './timezone'

// Legacy dateString values may use a different timezone. The captured instant
// is authoritative and does not need a migration when the company clock changes.
export function captureDayFilters(day, timezone) {
  return [
    { field: 'capturedAt', operator: '>=', value: getStartOfDayInTimezone(day, timezone) },
    { field: 'capturedAt', operator: '<=', value: getEndOfDayInTimezone(day, timezone) },
  ]
}

export function validCaptureDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)
}
