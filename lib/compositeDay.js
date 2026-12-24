import { getDateKeyInTimezone, shiftDateKey } from './timezone'
import { captureDayFilters } from './captureDay'

// Archived keys can be UTC, IST or a previous company zone. The maximum
// separation between two civil clocks is 26 hours (UTC-12 through UTC+14).
export function archiveScope(day) {
  return { field: 'dateString', operator: 'in', value: [-2, -1, 0, 1, 2].map(n => shiftDateKey(day, n)) }
}

// Read-only projection. A tile's identity and source rectangle always refer
// to its original stored mosaic, never to its position in the corrected day.
export function projectCompositeDay(records, userId, day, timezone) {
  const [start, end] = captureDayFilters(day, timezone).map(filter => +filter.value)
  const entries = []
  const seen = new Set()
  let unlocated = 0
  let changed = false
  for (const source of records) {
    if (String(source.user) !== String(userId)) continue
    const nativeDay = source.dateString === day
    const tiles = source.tiles || []
    if (!tiles.length && nativeDay) unlocated += source.tileCount || 0
    for (const tile of tiles) {
      const time = tile.capturedAt == null ? NaN : new Date(tile.capturedAt).getTime()
      const known = Number.isFinite(time)
      const matches = known ? time >= start && time <= end : nativeDay
      if (matches !== nativeDay) changed = true
      if (!matches) continue
      const key = tile.originalScreenshotId ? String(tile.originalScreenshotId) : source._id + ':' + tile.index
      if (seen.has(key)) { changed = true; continue }
      seen.add(key)
      entries.push({ source, tile, time: known ? time : null })
    }
  }
  entries.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))
  const dated = entries.filter(entry => entry.time !== null)
  // A report can follow an intact mosaic to a different day. Never transfer
  // a score to a slice, a merged group or an empty day.
  const firstSource = entries[0]?.source
  const whole = firstSource && !unlocated && entries.length === firstSource.tiles.length &&
    entries.every(entry => entry.source === firstSource)
  const analysisDay = changed ? (whole ? firstSource.dateString : null) : day
  return {
    entries, changed, analysisDay, count: entries.length + unlocated,
    first: dated[0]?.tile.capturedAt || null, last: dated.at(-1)?.tile.capturedAt || null,
  }
}

export async function readCompositeDay(store, userId, day, timezone) {
  const { records } = await store.list('screenshotcomposites', {
    filters: [{ field: 'user', operator: '==', value: String(userId) }, archiveScope(day)],
    limit: 5,
  })
  return projectCompositeDay(records, userId, day, timezone)
}

export function sourceImageUrl(source) {
  return `/api/productivity/composite/image?id=${source._id}&userId=${source.user}&date=${source.dateString}`
}

// Range reports must not count a whole-day analysis twice or apportion it
// between days. Compare only retained archive days, not every historical date.
export function alignAnalyses(analyses, records, userId, timezone, start, end) {
  const sources = records.filter(record => String(record.user) === String(userId))
  const days = new Set()
  for (const source of sources) {
    days.add(source.dateString)
    let min = Infinity, max = -Infinity
    for (const tile of source.tiles || []) {
      if (tile.capturedAt == null) continue
      const ms = +new Date(tile.capturedAt)
      if (Number.isFinite(ms)) { min = Math.min(min, ms); max = Math.max(max, ms) }
    }
    if (Number.isFinite(min)) {
      days.add(getDateKeyInTimezone(new Date(min), timezone))
      days.add(getDateKeyInTimezone(new Date(max), timezone))
    }
  }
  const byDay = new Map(analyses.map(doc => [doc.dateString || new Date(doc.date).toISOString().slice(0, 10), doc]))
  const result = []
  for (const date of new Set([...days, ...byDay.keys()])) {
    if ((start && date < start) || (end && date > end)) continue
    let origin = date
    if (days.has(date)) {
      const keys = archiveScope(date).value
      origin = projectCompositeDay(sources.filter(record => keys.includes(record.dateString)), userId, date, timezone).analysisDay
    }
    const doc = origin && byDay.get(origin)
    if (doc) result.push(origin === date ? doc : { ...doc, dateString: date, date: new Date(date) })
  }
  return result
}
