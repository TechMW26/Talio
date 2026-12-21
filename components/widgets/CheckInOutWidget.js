'use client'

import ProfileAvatar from '@/components/profile/ProfileAvatar'
import styles from './CheckInOutWidget.module.css'
import { useEffect, useState } from 'react'
import Link from 'next/link'

import { Card, CardBody, Button, Chip, Heading2 } from '@/components/ui/fernly'
import { formatDesignation } from '@/lib/formatters'
import LocationAccessStatus from '@/components/attendance/LocationAccessStatus'
import DayCompass from './DayCompass'
import MobileWorkday from './MobileWorkday'

export default function CheckInOutWidget({
  compact = false,
  attendancePending = false,
  attendanceError = false,
  user,
  employeeData,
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
  enableDayCompassTasks = false,
  enableMeetingReminders = false,
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    if ((!compact && !todayAttendance?.checkIn) || todayAttendance?.checkOut) return
    if (compact) {
      // Tick on the minute, including on return from a suspended WebView.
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
    }
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [todayAttendance?.checkIn, todayAttendance?.checkOut, compact])
  const start = todayAttendance?.checkIn ? +new Date(todayAttendance.checkIn) : NaN
  const end = todayAttendance?.checkOut ? +new Date(todayAttendance.checkOut) : now
  const elapsed = Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.floor((end - start) / 60000) : null
  const schedule = companySettings?.workingHours || {}
  const shiftStart = formatScheduleTime(companySettings?.checkInTime || schedule.checkInTime)
  const shiftEnd = formatScheduleTime(companySettings?.checkOutTime || schedule.checkOutTime)
  const target = Number(schedule.fullDayHours)

  const getStatus = () => {
    if (todayAttendance?.workFromHome && todayAttendance?.checkIn) return { text: 'WFH', color: 'success' }
    const labels = { 'half-day': 'Half Day', 'on-leave': 'On Leave', absent: 'Absent' }
    if (labels[todayAttendance?.status]) return { text: labels[todayAttendance.status], color: 'warning' }
    if (!todayAttendance?.checkIn) return { text: 'Not Checked In', color: 'warning' }
    if (todayAttendance?.checkOut) return { text: 'Day Complete', color: 'success' }
    return { text: 'Working', color: 'success' }
  }

  const status = getStatus()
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

  if (compact) return <MobileWorkday
    now={now} elapsed={elapsed} attendance={todayAttendance} status={status.text}
    timeZone={companySettings?.timezone} shiftStart={shiftStart} shiftEnd={shiftEnd} target={target}
    pending={attendancePending} error={attendanceError} saving={attendanceLoading} locating={locationLoading}
    onClockIn={onClockIn} onClockOut={onClockOut}
  >{locationStatus}</MobileWorkday>

  const getDepartmentName = () => {
    const dept = employeeData?.department || user?.department
    if (!dept) return null
    return typeof dept === 'object' ? dept.name : dept
  }

  const getDesignationText = () => {
    const designation = employeeData?.designation || user?.designation
    if (!designation) return null
    return String(formatDesignation(designation, employeeData || user)).replace(/^\((.+)\) - \1$/i, '$1')
  }

  const departmentName = getDepartmentName()
  const designationText = getDesignationText()
  const employeeCode = employeeData?.employeeCode || user?.employeeCode || user?.employeeNumber

  const getUserName = () => {
    if (employeeData) {
      return `${employeeData.firstName || ''} ${employeeData.lastName || ''}`.trim()
    }
    if (user?.firstName && user?.lastName) {
      return `${user.firstName} ${user.lastName}`
    }
    return 'User'
  }

  return (
    <section className={styles.layout} aria-label="Check in and out">
    <Card className={styles.panel} data-status={status.color} radius="lg">
      <CardBody className={styles.body}>
        <div className={styles.hero}>
          <div className={styles.portrait}>
            <ProfileAvatar person={employeeData ? { ...user, employeeId: employeeData } : user} name={getUserName()} className={styles.avatar} />
          </div>
          <div className={styles.identity}>
            <Heading2>{getUserName()}</Heading2>
            {(designationText || departmentName || employeeCode) && <p className={styles.role}>
              {[designationText, departmentName, employeeCode].filter(Boolean).join(' · ')}
            </p>}
            <Chip size="sm" variant="flat" className={styles.status} startContent={<i aria-hidden="true" />}>{status.text}</Chip>
          </div>
        </div>

      <DayCompass enabled={enableDayCompassTasks} meetingsEnabled={enableMeetingReminders} />
      </CardBody>
    </Card>
    <div className={styles.punches}>
      <section className={`${styles.punch} ${styles.arrival}`} aria-label="Check in card">
        <h3>Check In</h3>
        <p className={styles.time}>{formatPunchTime(todayAttendance?.checkIn)}</p>
        <Button onPress={() => onClockIn()} isDisabled={Boolean(attendanceLoading || locationLoading || todayAttendance?.checkIn)} isLoading={attendanceLoading || locationLoading} className={styles.checkIn}>Check In</Button>
      </section>
      <section className={`${styles.punch} ${styles.departure}`} aria-label="Check out card">
        <h3>Check Out</h3>
        <p className={styles.time}>{formatPunchTime(todayAttendance?.checkOut)}</p>
        <Button onPress={() => onClockOut()} isDisabled={Boolean(attendanceLoading || locationLoading || !todayAttendance?.checkIn || todayAttendance?.checkOut)} isLoading={attendanceLoading || locationLoading} className={styles.checkOut}>Check Out</Button>
      </section>
      <section className={`${styles.punch} ${styles.duration}`} aria-label="Time worked card">
        <h3>Time worked</h3>
        <p className={styles.time} aria-live="off">{attendanceLoading ? '—' : elapsed === null ? '--:--' : `${Math.floor(elapsed / 60)}h ${String(elapsed % 60).padStart(2, '0')}m`}</p>
        <footer className={styles.cardFooter}><p>{elapsed === null ? 'Starts when you check in.' : 'Since check-in · includes breaks'}</p><Link href="/dashboard/attendance">View attendance →</Link></footer>
      </section>
      <section className={`${styles.punch} ${styles.schedule}`} aria-label="Work schedule card">
        <h3>Work schedule</h3>
        <div className={styles.shiftTimes}>{shiftStart && shiftEnd ? <><strong>{shiftStart}</strong><span>to</span><strong>{shiftEnd}</strong></> : <strong>Not configured</strong>}</div>
        <footer className={styles.cardFooter}><p>{companySettings?.timezone || 'Company timezone unavailable'}</p>{Number.isFinite(target) && target > 0 && <span>{target}h daily target</span>}</footer>
      </section>
        <div className={styles.location}>
          {locationStatus}
        </div>
    </div>

    </section>
  )
}

function formatPunchTime(value) {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    : '--:--'
}

function formatScheduleTime(value) {
  const match = typeof value === 'string' && /^(\d{1,2}):(\d{2})$/.exec(value)
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null
  const hour = Number(match[1])
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'am' : 'pm'}`
}
