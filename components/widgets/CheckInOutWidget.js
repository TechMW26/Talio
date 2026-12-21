'use client'

import { useEffect, useState } from 'react'
import LocationAccessStatus from '@/components/attendance/LocationAccessStatus'
import MobileWorkday from './MobileWorkday'

export default function CheckInOutWidget({
  compact = false,
  attendancePending = false,
  attendanceError = false,
  todayAttendance,
  companySettings,
  attendanceLoading,
  onClockIn,
  onClockOut,
  geofence,
  permissionStatus,
  capturedLocation,
  locationError,
  locationLoading,
  onRetryLocation,
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (todayAttendance?.checkOut) return
    // Tick on the minute and catch up after a suspended window resumes.
    let timeout
    const tick = () => {
      clearTimeout(timeout)
      setNow(Date.now())
      timeout = setTimeout(tick, 60000 - Date.now() % 60000)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [todayAttendance?.checkOut])
  const start = todayAttendance?.checkIn ? +new Date(todayAttendance.checkIn) : NaN
  const end = todayAttendance?.checkOut ? +new Date(todayAttendance.checkOut) : now
  const elapsed = Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.floor((end - start) / 60000) : null
  const schedule = companySettings?.workingHours || {}
  const shiftStart = formatScheduleTime(companySettings?.checkInTime || schedule.checkInTime)
  const shiftEnd = formatScheduleTime(companySettings?.checkOutTime || schedule.checkOutTime)
  const target = Number(schedule.fullDayHours)

  const labels = { 'half-day': 'Half Day', 'on-leave': 'On Leave', absent: 'Absent' }
  const status = todayAttendance?.workFromHome && todayAttendance?.checkIn
    ? 'WFH'
    : labels[todayAttendance?.status] || (todayAttendance?.checkIn ? 'Working' : 'Not Checked In')
  const locationStatus = <LocationAccessStatus
    compact
    showLocation
    geofence={geofence}
    permissionStatus={permissionStatus}
    location={capturedLocation}
    error={locationError}
    loading={locationLoading}
    onRetry={onRetryLocation}
  />

  return <MobileWorkday compact={compact}
    now={now} elapsed={elapsed} attendance={todayAttendance} status={status}
    timeZone={companySettings?.timezone} shiftStart={shiftStart} shiftEnd={shiftEnd} target={target}
    pending={attendancePending} error={attendanceError} saving={attendanceLoading} locating={locationLoading}
    onClockIn={onClockIn} onClockOut={onClockOut}
  >{locationStatus}</MobileWorkday>
}

function formatScheduleTime(value) {
  const match = typeof value === 'string' && /^(\d{1,2}):(\d{2})$/.exec(value)
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null
  const hour = Number(match[1])
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'am' : 'pm'}`
}
