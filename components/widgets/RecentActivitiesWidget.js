'use client'

import useAuthedSWR from '@/hooks/useAuthedSWR'
import { dashboardPreviewLimit } from '@/lib/dashboardPreview'
import { getTimezone } from '@/lib/timezone'
import DatedWidgetList from './DatedWidgetList'

export default function RecentActivitiesWidget({ employeeId, timeZone, limit }) {
  // Omitting employeeId on this endpoint can return team-wide records.
  const feed = useAuthedSWR(employeeId ? `/api/attendance?employeeId=${encodeURIComponent(employeeId)}` : null,
    { keepPreviousData: false })
  if (!employeeId) return null

  const records = feed.data?.data
  const format = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: getTimezone(timeZone),
  })
  const items = (Array.isArray(records) ? records : [])
    .filter(row => row.employee?._id === employeeId)
    .flatMap(row => ['checkIn', 'checkOut'].flatMap(field => {
      if (!row[field]) return []
      const date = new Date(row[field])
      if (!Number.isFinite(+date)) return []
      return [{ id: row._id + '-' + field, title: field === 'checkIn' ? 'Checked in' : 'Checked out',
        date: date.toISOString(), label: format.format(date) }]
    }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, dashboardPreviewLimit(limit))

  return <DatedWidgetList title="Recent Activities" href="/dashboard/attendance" feed={feed}
    items={items} empty="No recent attendance activity." />
}
