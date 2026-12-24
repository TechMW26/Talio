import Link from 'next/link'
import { HiOutlineArrowUpRight } from 'react-icons/hi2'
import { getTimezone } from '@/lib/timezone'
import { workedTime } from './AttendanceHeaderSummary'
import desktop from './DesktopWorkday.module.css'
import mobile from '../dashboard/MobileHome.module.css'

function Landscape({ className, compact }) {
  return <svg aria-hidden="true" className={className} viewBox="0 0 240 138" preserveAspectRatio={compact ? undefined : 'xMaxYMax slice'} fill="none">
    <circle cx="159" cy="68" r="60" stroke="#d7ffea" strokeOpacity=".12" />
    <circle cx="159" cy="68" r="45" stroke="#d7ffea" strokeOpacity=".18" />
    <circle cx="159" cy="68" r="29" fill="#ffdeb1" />
    <path fill="#528b82" d="M8 120Q80 44 141 79T240 62V138H8Z" />
    <path fill="#316860" d="M42 126Q129 103 173 75T240 56V138H42Z" />
    <path fill="#214e4b" d="M0 84Q83 71 128 99T240 93V138H0Z" />
    <path fill="#163b39" d="M0 128Q99 128 154 107T240 87V138H0Z" />
  </svg>
}

export default function MobileWorkday({
  compact = true, now, elapsed, attendance, status, timeZone, shiftStart, shiftEnd, target,
  pending, error, saving, locating, onClockIn, onClockOut, children,
}) {
  const styles = compact ? mobile : desktop
  const { checkIn, checkOut } = attendance || {}
  const clock = new Intl.DateTimeFormat('en-IN', {
    timeZone: getTimezone(timeZone), hour: 'numeric', minute: '2-digit', hour12: true,
  })
  const format = value => Number.isFinite(+new Date(value)) ? clock.format(new Date(value)) : '—'
  const label = checkOut ? 'Day complete' : checkIn ? 'Clock out' : 'Clock in'
  const schedule = shiftStart && shiftEnd ? `${shiftStart} – ${shiftEnd}` : ''
  const hours = target > 0 && Number.isFinite(target) ? target : null
  const remaining = Math.max(0, Math.round(hours * 60) - elapsed)
  const progress = remaining ? `${Math.floor(remaining / 60)}h ${remaining % 60}m left` : 'Target reached'
  const punches = checkIn ? `In ${format(checkIn)}${checkOut ? ` · Out ${format(checkOut)}` : ''}` : ''
  const details = checkIn
    ? [punches, hours && !checkOut && elapsed !== null && progress]
    : [schedule, hours && `${hours}h target`]
  return <section aria-label="Clock in and out" className={styles.workday}>
    <Landscape compact={compact} className={styles.landscape} />
    <div className={styles.status}>
      <span>{pending ? 'Attendance' : checkOut ? label : status}</span>
      {!pending && !checkOut && <Link href="/dashboard/attendance">History <HiOutlineArrowUpRight aria-hidden="true" /></Link>}
    </div>
    {pending ? <p role="status" className={styles.wait}>
      {error ? 'Attendance unavailable. Retry data above.' : 'Loading attendance…'}
    </p> : <>
      <p className={styles.clock}>
        {checkIn ? <>{workedTime(attendance, now)} <small>worked</small></> : format(now)}
      </p>
      {details.some(Boolean) && <p className={styles.timing}>{details.filter(Boolean).join(' · ')}</p>}
      {checkOut
        ? <Link href="/dashboard/attendance" className={styles.punch}>View attendance <HiOutlineArrowUpRight aria-hidden="true" /></Link>
        : <button type="button" className={styles.punch} disabled={saving || locating} onClick={() => checkIn ? onClockOut() : onClockIn()}>
            {locating ? 'Getting location…' : saving ? 'Saving…' : label}
          </button>}
      <div className={styles.location}>{children}</div>
    </>}
  </section>
}
