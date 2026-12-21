'use client'

import Link from 'next/link'
import { useState } from 'react'
import mobile from '../dashboard/MobileHome.module.css'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { NativeButton } from '@/components/ui/fernly/native'
import { buildUpcomingReminders } from '@/lib/dayCompass'
import styles from './DayCompass.module.css'

const reminderTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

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

export default function DayCompass({ enabled = false, meetingsEnabled = false, compact = false, previewCount = 3 }) {
  const [expanded, setExpanded] = useState(false)
  const tasks = useReminderFeed(enabled ? '/api/projects/my-tasks?view=upcoming' : null)
  const meetings = useReminderFeed(meetingsEnabled ? '/api/meetings?view=upcoming&limit=5' : null)
  if (!enabled && !meetingsEnabled) return null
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
      return <Link key={reminder.id} href={reminder.href} className={mobile.event}>
        <span><strong>{reminder.title}</strong>
          <span className={mobile.meta}>{reminder.kind} · <time dateTime={reminder.at}>{reminderTime.format(new Date(reminder.at))} IST</time></span>
        </span>
        {reminder.priority === 'high' ? <small>High</small> : <span className="sr-only">{reminder.priority} priority</span>}
      </Link>
    })}
    {feedback}
  </section>

  return <section className={styles.compass} aria-labelledby="profile-upcoming-title">
      <div className={styles.heading}><h3 id="profile-upcoming-title">Upcoming</h3><span>IST</span></div>
      <div className={styles.reminders} role="region" aria-label="Upcoming reminders" tabIndex={0}>
        {reminders.map(reminder => <Link key={reminder.id} href={reminder.href} className={styles.reminder}>
          <span className={styles.reminderCopy}><span className={styles.reminderMeta}>{reminder.kind} · <time dateTime={reminder.at}>{reminderTime.format(new Date(reminder.at))}</time></span><strong title={reminder.title}>{reminder.title}</strong></span>
          <span className={styles.priority} data-priority={reminder.priority}>{reminder.priority}</span>
        </Link>)}
        {feedback}
      </div>
  </section>
}
