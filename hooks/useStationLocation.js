import { useEffect, useState } from 'react'
import { faceRequest, position } from '@/lib/client/faceClock'
import { createInstantInTimezone, getDateTimePartsInTimezone, getDayNameInTimezone } from '@/lib/timezone'

const lead = 5 * 60000

// Find the next distinct pre-shift instant, including overnight and DST changes.
export function nextStationFix(shifts = [], now = Date.now()) {
  let next = Infinity
  for (const { start, timezone, days } of shifts) {
    const [hour, minute] = start.split(':').map(Number)
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) continue
    const { year, month, day } = getDateTimePartsInTimezone(now + lead, timezone)
    for (let offset = 0; offset <= 7; offset++) {
      const date = new Date(Date.UTC(year, month - 1, day + offset))
      const shift = createInstantInTimezone({
        year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour, minute,
      }, timezone)
      const at = +shift - lead
      if (at <= now || !days.includes(getDayNameInTimezone(shift, timezone))) continue
      next = Math.min(next, at)
      break
    }
  }
  return next
}

// The paired page owns location, independent of camera restarts or scan count.
export default function useStationLocation(slug, device) {
  const [fix, setFix] = useState(null)
  useEffect(() => {
    setFix(null)
    if (!device) return
    const controller = new AbortController()
    const { signal } = controller
    let timer, retryTimer, pending, uploading = false
    async function upload() {
      if (!pending || uploading || signal.aborted) return
      const point = pending
      uploading = true
      try {
        const { station } = await faceRequest({ action: 'locate', ...point }, slug, signal)
        if (signal.aborted || point !== pending) return
        pending = null
        setFix({ device, ...point, station })
      } catch (error) {
        if (signal.aborted || point !== pending) return
        setFix({ device, unavailable: true })
        if (error.transient) retryTimer = setTimeout(upload, 15000)
      } finally {
        uploading = false
        if (pending && point !== pending) upload()
      }
    }
    async function locate() {
      clearTimeout(retryTimer)
      pending = null
      const at = nextStationFix(device.shifts)
      if (Number.isFinite(at)) timer = setTimeout(locate, Math.max(1, at - Date.now()))
      try {
        const point = await position()
        if (signal.aborted) return
        pending = point
        upload()
      } catch {
        if (!signal.aborted) setFix({ device, unavailable: true })
      }
    }
    timer = setTimeout(locate, 0)
    window.addEventListener('online', upload)
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(retryTimer)
      window.removeEventListener('online', upload)
    }
  }, [slug, device])
  return fix?.device === device ? fix : null
}
