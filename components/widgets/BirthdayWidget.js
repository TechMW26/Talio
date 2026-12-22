'use client'

import { useMemo } from 'react'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { buildCalendarEvents } from '@/lib/client/calendarEvents'
import { getTimezone, getTodayDateString } from '@/lib/timezone'
import { dashboardPreviewLimit } from '@/lib/dashboardPreview'
import DatedWidgetList from './DatedWidgetList'

export default function BirthdayWidget({ timeZone, limit }) {
  const feed = useAuthedSWR('/api/employees/birthdays', { keepPreviousData: false })
  const birthdays = feed.data?.data
  const today = getTodayDateString(getTimezone(timeZone))
  const items = useMemo(() => {
    if (!Array.isArray(birthdays)) return []
    const format = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    const nextYear = String(Number(today.slice(0, 4)) + 1) + today.slice(4)
    return buildCalendarEvents({ birthdays }, Number(today.slice(0, 4)))
      .filter(event => event.date >= today && event.date < nextYear)
      .slice(0, dashboardPreviewLimit(limit))
      .map(event => ({ ...event, label: event.date === today ? 'Today' : format.format(new Date(event.date)) }))
  }, [birthdays, today, limit])

  return <DatedWidgetList title="Upcoming Birthdays" href="/dashboard/calendar" feed={feed}
    items={items} empty="No upcoming birthdays." />
}
