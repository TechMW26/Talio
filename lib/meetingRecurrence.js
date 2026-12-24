import { getDateTimePartsInTimezone, createInstantInTimezone, getDateKeyInTimezone } from './timezone'

const MAX_OCCURRENCES = 120

function startOfDay(value) {
  const date = new Date(value)
  date.setUTCHours(0, 0, 0, 0)
  return date
}

export function generateRecurringStarts(firstStart, recurrence = {}, timezone) {
  const instant = new Date(firstStart)
  if (!Number.isFinite(+instant) || !Number.isFinite(Date.parse(recurrence.endDate))) return []
  // Walk calendar labels in UTC, then resolve each wall time with its own DST offset.
  const parts = getDateTimePartsInTimezone(instant, timezone)
  const first = new Date(Date.UTC(parts.year, parts.month - 1, parts.day))
  const until = new Date(getDateKeyInTimezone(recurrence.endDate, timezone))
  if (until < first) return []
  const interval = Math.max(1, Math.min(52, Number(recurrence.interval) || 1))
  const pattern = recurrence.pattern || 'weekly'
  const starts = []

  if (pattern === 'weekly') {
    const weekdays = [...new Set((recurrence.daysOfWeek || [first.getUTCDay()]).map(Number))]
      .filter(day => day >= 0 && day <= 6)
    if (!weekdays.length) return [instant]
    const firstWeek = startOfDay(first)
    firstWeek.setUTCDate(firstWeek.getUTCDate() - firstWeek.getUTCDay())
    const cursor = new Date(first)

    while (cursor <= until && starts.length < MAX_OCCURRENCES) {
      const cursorWeek = startOfDay(cursor)
      cursorWeek.setUTCDate(cursorWeek.getUTCDate() - cursorWeek.getUTCDay())
      const weeksSinceFirst = Math.round((cursorWeek - firstWeek) / (7 * 24 * 60 * 60 * 1000))
      if (weeksSinceFirst % interval === 0 && weekdays.includes(cursor.getUTCDay())) {
        starts.push(new Date(cursor))
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
  } else {
    const cursor = new Date(first)
    while (cursor <= until && starts.length < MAX_OCCURRENCES) {
      starts.push(new Date(cursor))
      if (pattern === 'daily') cursor.setUTCDate(cursor.getUTCDate() + interval)
      else if (pattern === 'biweekly') cursor.setUTCDate(cursor.getUTCDate() + (14 * interval))
      else cursor.setUTCMonth(cursor.getUTCMonth() + interval)
    }
  }

  if (!starts.some(date => date.getTime() === first.getTime())) starts.unshift(first)
  return starts.sort((a, b) => a - b).slice(0, MAX_OCCURRENCES).map(day =>
    +day === +first ? instant : createInstantInTimezone({
      ...parts, year: day.getUTCFullYear(), month: day.getUTCMonth() + 1,
      day: day.getUTCDate(), millisecond: instant.getUTCMilliseconds(),
    }, timezone))
}
