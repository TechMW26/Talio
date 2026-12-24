import { getTimezone } from '@/lib/timezone'
import { accountTimezone } from '@/lib/companyClock.server'
import { profilePhotoFields } from '@/lib/profilePhoto'
import { NextResponse } from 'next/server'
import { getAuthAndDatabase } from '@/lib/auth'
import { ATTENDANCE_DATABASE_OPTIONS, listAttendanceRecords, populateAttendanceEmployee, attendanceError } from '@/lib/platform/firestoreAttendance.server'
import { getAttendanceDayRange } from '@/lib/attendanceAutoCheckout'
export const dynamic = 'force-dynamic'
export async function GET(request) {
  try {
    const auth = await getAuthAndDatabase(request, ATTENDANCE_DATABASE_OPTIONS)
    if (!auth.success) throw attendanceError(auth.message, 401)
    if (auth.user.role !== 'admin') throw attendanceError('Access denied', 403)
    const value = new URL(request.url).searchParams.get('date'), date = value ? new Date(value) : new Date()
    if (Number.isNaN(+date)) throw attendanceError('Invalid date')
    const timezone = await accountTimezone(auth.database, auth.user)
    const range = getAttendanceDayRange(value || date, timezone)
    const rows = await listAttendanceRecords(auth.database, 'employees', [{ field: 'status', operator: '==', value: 'active' }])
    const employees = await Promise.all(rows.map(employee => populateAttendanceEmployee(auth.database, employee)))
    const ranges = new Map([[timezone, range]])
    const zones = new Map()
    for (const employee of employees) {
      const zone = getTimezone(employee.company?.timezone || employee.company?.workingHours?.timezone || timezone)
      zones.set(employee._id, zone)
      if (!ranges.has(zone)) ranges.set(zone, getAttendanceDayRange(value || date, zone))
    }
    // Fetch one bounded window, then match each employee's own local day.
    const windows = [...ranges.values()]
    const records = await listAttendanceRecords(auth.database, 'attendances', [
      { field: 'date', operator: '>=', value: new Date(Math.min(...windows.map(day => +day.start))) },
      { field: 'date', operator: '<=', value: new Date(Math.max(...windows.map(day => +day.end))) },
    ])
    const map = new Map()
    for (const record of records) {
      const day = ranges.get(zones.get(record.employee))
      const instant = new Date(record.date)
      if (day && instant >= day.start && instant <= day.end) map.set(record.employee, record)
    }
    const data = employees.map(e => {
      const record = map.get(e._id)
      const companyTimezone = zones.get(e._id)
      return { _id: record?._id || 'absent-' + e._id, employee: { _id: e._id, employeeCode: e.employeeCode, firstName: e.firstName, lastName: e.lastName, ...profilePhotoFields(e), email: e.email, department: e.department ? { _id: e.department._id, name: e.department.name } : null, companyTimezone },
        date: record?.date || ranges.get(companyTimezone).start, checkInTime: record?.checkIn || null, checkOutTime: record?.checkOut || null, checkInStatus: record?.checkInStatus || null, checkOutStatus: record?.checkOutStatus || null,
        status: record?.status || 'absent', workHours: record?.workHours || 0, notes: record?.notes || (record ? '' : 'No attendance record'), ...(record?.location ? { location: record.location } : {}) }
    })
    const priority = { 'in-progress': 1, present: 2, 'half-day': 3, absent: 4 }
    data.sort((a,b) => (priority[a.status] || 5) - (priority[b.status] || 5))
    return NextResponse.json({ success: true, data, summary: { total: data.length, present: data.filter(r=>r.status === 'present').length, inProgress: data.filter(r=>r.status === 'in-progress').length, absent: data.filter(r=>r.status === 'absent').length, halfDay: data.filter(r=>r.status === 'half-day').length, date: range.start.toISOString() } })
  } catch(error) { return NextResponse.json({ success: false, message: error.message }, { status: error.status || 500 }) }
}
