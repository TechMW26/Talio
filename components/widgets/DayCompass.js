'use client'

import Link from 'next/link'
import { HiOutlineChevronRight } from 'react-icons/hi2'
import { useState } from 'react'
import mobile from '../dashboard/MobileHome.module.css'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { NativeButton } from '@/components/ui/fernly/native'
import { buildUpcomingReminders } from '@/lib/dayCompass'
import { getTimezone } from '@/lib/timezone'
import styles from './DayCompass.module.css'

function useReminderFeed(url) {
  const { data, error, isLoading, isValidating, mutate } = useAuthedSWR(url, { refreshInterval: 0 })
  const valid = Array.isArray(data?.data)
  const loading = url && !valid && (isLoading || isValidating || (!data && !error))
  return {
    rows: url && valid && ![401, 403].includes(error?.status) ? data.data : [],
    loading,
    failed: url && !loading && (error || !valid),
    retrying: isValidating,
    retry: mutate,
  }
}

export default function DayCompass({ enabled = false, meetingsEnabled = false, compact = false, previewCount = 3, timeZone }) {
  const [expanded, setExpanded] = useState(false)
  const tasks = useReminderFeed(enabled ? '/api/projects/my-tasks?view=upcoming' : null)
  const meetings = useReminderFeed(meetingsEnabled ? '/api/meetings?view=upcoming&limit=5' : null)
  if (!enabled && !meetingsEnabled) return null
  const zone = getTimezone(timeZone)
  const date = new Intl.DateTimeFormat('en-IN', { timeZone: zone, month: 'short', day: 'numeric' })
  const clock = new Intl.DateTimeFormat('en-IN', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true })
  const zoneName = new Intl.DateTimeFormat('en-IN', { timeZone: zone, timeZoneName: 'short' })
    .formatToParts().find(part => part.type === 'timeZoneName')?.value
  const reminders = buildUpcomingReminders(tasks.rows, meetings.rows)
  const loading = tasks.loading || meetings.loading
  const failed = [tasks, meetings].filter(feed => feed.failed)
  const unavailable = failed.length === 2 ? 'Reminders' : tasks.failed ? 'Task deadlines' : 'Meetings'
  const expected = enabled && meetingsEnabled ? 'deadlines or meetings' : enabled ? 'deadlines' : 'meetings'
  const feedback = <>
    {loading && <p className={styles.footnote} role="status">Loading reminders…</p>}
    {failed.length > 0 && <p className={styles.footnote} role="status">{unavailable} couldn’t refresh. <NativeButton type="button" disabled={failed.some(feed => feed.retrying)} onClick={() => failed.forEach(feed => feed.retry())}>Retry reminders</NativeButton></p>}
    {!reminders.length && !loading && !failed.length && <p className={styles.footnote}>No upcoming {expected}.</p>}
  </>

  if (compact) return <section className={mobile.agenda} aria-labelledby="mobile-upcoming">
    <div className={mobile.agendaHeader}>
      <h2 id="mobile-upcoming">Upcoming</h2>
      {reminders.length > previewCount && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show less' : `See all (${reminders.length})`}
      </button>}
    </div>
    {(expanded ? reminders : reminders.slice(0, previewCount)).map(reminder => {
      const at = new Date(reminder.at)
      const parts = Object.fromEntries(date.formatToParts(at).map(({ type, value }) => [type, value]))
      return <Link key={reminder.id} href={reminder.href} className={mobile.event}>
        <time className={mobile.dateTile} dateTime={reminder.at}>{parts.month}<b>{parts.day}</b></time>
        <span><strong>{reminder.title}</strong>
          <span className={mobile.meta}><span>{reminder.kind} · {date.format(at)}, </span>{clock.format(at)} {zoneName}
            {reminder.priority === 'high' && <small> · High priority</small>}
          </span>
        </span>
        {reminder.priority !== 'high' && <span className="sr-only">{reminder.priority} priority</span>}
        <HiOutlineChevronRight className={mobile.eventArrow} aria-hidden="true" />
      </Link>
    })}
    {feedback}
  </section>

  return <section className={styles.compass} aria-labelledby="profile-upcoming-title">
      <div className={styles.heading}><h3 id="profile-upcoming-title">Upcoming</h3><span>{zoneName}</span></div>
      <div className={styles.reminders} role="region" aria-label="Upcoming reminders" tabIndex={0}>
        {reminders.map(reminder => <Link key={reminder.id} href={reminder.href} className={styles.reminder}>
          <time dateTime={reminder.at}>
            <strong>{clock.format(new Date(reminder.at))}</strong>
            {date.format(new Date(reminder.at))}
          </time>
          <span className={styles.reminderCopy}>
            <strong title={reminder.title}>{reminder.title}</strong>
            {reminder.kind}
          </span>
          <span className={styles.priority} data-priority={reminder.priority}>{reminder.priority}</span>
        </Link>)}
        {feedback}
      </div>
  </section>
}
