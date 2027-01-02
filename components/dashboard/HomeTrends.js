'use client'

import Link from 'next/link'
import { useMemo } from 'react'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { isUpcomingTask } from '@/lib/dayCompass'
import { getDateKeyInTimezone } from '@/lib/timezone'
import styles from './MobileHome.module.css'

// Add calendar days (not 24-hour local intervals) across DST and month boundaries.
function deadlines(tasks, today, timeZone) {
  const start = Date.parse(getDateKeyInTimezone(today, timeZone))
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' })
  const date = new Intl.DateTimeFormat('en-IN', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone })
  const days = Array.from({ length: 7 }, (_, i) => ({
    label: weekday.format(start + i * 86400000), count: 0,
  }))
  for (const task of tasks) {
    if (!isUpcomingTask(task, today)) continue
    const parts = Object.fromEntries(date.formatToParts(new Date(task.dueDate)).map(part => [part.type, part.value]))
    const offset = (Date.UTC(parts.year, parts.month - 1, parts.day) - start) / 86400000
    if (days[offset]) days[offset].count++
  }
  return days
}

function Trend({ feed, valid, label, href, children }) {
  if (feed.error || (!valid && feed.data)) return <div className={styles.trend}>
    <strong>{label}</strong>
    <button type="button" disabled={feed.isValidating} onClick={() => feed.mutate()}>Retry {label.toLowerCase()}</button>
  </div>
  return <Link className={styles.trend} href={href} prefetch={false}>
    <strong>{label} <span aria-hidden="true">↗</span></strong>
    {valid ? children : <span role="status">Loading…</span>}
  </Link>
}

function Attendance({ employeeId }) {
  const feed = useAuthedSWR('/api/attendance/summary?employeeId=' + encodeURIComponent(employeeId), { keepPreviousData: false })
  const { presentDays, absentDays, month } = feed.data?.data || {}
  const valid = [presentDays, absentDays].every(n => Number.isInteger(n) && n >= 0)
  const recorded = presentDays + absentDays
  const percent = recorded ? Math.round(presentDays * 100 / recorded) : 0
  return <Trend feed={feed} valid={valid} label="Attendance" href="/dashboard/attendance">
    <span className={styles.ring} style={{ '--share': percent + '%' }}>{recorded ? percent + '%' : '–'}</span>
    <small>{recorded ? presentDays + '/' + recorded + ' present' : 'No records'} · {month?.slice(0, 3) || 'This month'}</small>
  </Trend>
}

function Deadlines({ today, timeZone }) {
  // Same SWR key as the agenda so both views share one authenticated request.
  const feed = useAuthedSWR('/api/projects/my-tasks?view=upcoming', { keepPreviousData: false })
  const tasks = feed.data?.data
  const valid = Array.isArray(tasks)
  const days = useMemo(() => deadlines(valid ? tasks : [], today, timeZone), [tasks, valid, today, timeZone])
  const max = Math.max(1, ...days.map(day => day.count))
  const total = days.reduce((sum, day) => sum + day.count, 0)
  return <Trend feed={feed} valid={valid} label="Deadlines" href="/dashboard/projects/my-tasks">
    <span className={styles.dueCount}>{total} due</span>
    <span className={styles.bars} role="img" aria-label={days.map(d => d.label + ': ' + d.count).join(', ')}>
      {days.map(({ label, count }) => <span key={label}>
        {count > 0 && <b>{count}</b>}
        <i style={{ height: Math.max(3, count * 39 / max) }} data-empty={!count} /><span>{label[0]}</span>
      </span>)}
    </span>
    <small><span>{total ? total + ' due' : 'None due'} · </span>Next 7 days</small>
  </Trend>
}

export default function HomeTrends({ employeeId, showTasks, today, timeZone }) {
  if (!employeeId && !showTasks) return null
  return <section aria-label="My activity" className={styles.trends}>
    {employeeId && <Attendance employeeId={employeeId} />}
    {showTasks && <Deadlines today={today} timeZone={timeZone} />}
  </section>
}
