'use client'

import Link from 'next/link'
import { HiOutlineCalendarDays } from 'react-icons/hi2'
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

export default function DayCompass({ enabled = false, meetingsEnabled = false }) {
  const tasks = useReminderFeed(enabled ? '/api/projects/my-tasks?view=upcoming' : null)
  const meetings = useReminderFeed(meetingsEnabled ? '/api/meetings?view=upcoming&limit=5' : null)
  if (!enabled && !meetingsEnabled) return null
  const reminders = buildUpcomingReminders(tasks.rows, meetings.rows)
  const loading = tasks.loading || meetings.loading
  const failed = [tasks, meetings].filter(feed => feed.failed)
  const unavailable = failed.length === 2 ? 'Reminders' : tasks.failed ? 'Task deadlines' : 'Meetings'
  const expected = enabled && meetingsEnabled ? 'deadlines or meetings' : enabled ? 'deadlines' : 'meetings'

  return <section className={styles.compass} aria-labelledby="profile-upcoming-title">
      <div className={styles.heading}><h3 id="profile-upcoming-title"><HiOutlineCalendarDays aria-hidden="true" /> Upcoming</h3><span>IST</span></div>
      <div className={styles.reminders} role="region" aria-label="Upcoming reminders" tabIndex={0}>
        {reminders.map(reminder => <Link key={reminder.id} href={reminder.href} className={styles.reminder}>
          <span className={styles.reminderCopy}><span className={styles.reminderMeta}>{reminder.kind} · <time dateTime={reminder.at}>{reminderTime.format(new Date(reminder.at))}</time></span><strong title={reminder.title}>{reminder.title}</strong></span>
          <span className={styles.priority} data-priority={reminder.priority}>{reminder.priority}</span>
        </Link>)}
        {loading && <p className={styles.footnote} role="status">Loading reminders…</p>}
        {failed.length > 0 && <p className={styles.footnote} role="status">{unavailable} couldn’t refresh. <NativeButton type="button" disabled={failed.some(feed => feed.retrying)} onClick={() => failed.forEach(feed => feed.retry())}>Retry reminders</NativeButton></p>}
        {!reminders.length && !loading && !failed.length && <p className={styles.footnote}>No upcoming {expected}.</p>}
      </div>
  </section>
}
