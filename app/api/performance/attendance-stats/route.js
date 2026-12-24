import { companyClock } from '@/lib/companyClock.server'
import { getDayNameInTimezone, getStartOfDayInTimezone, getEndOfDayInTimezone } from '@/lib/timezone'
import { performanceDatabase, performanceEmployees, joinPerformanceEmployees, scopedPerformanceRecords, performanceDates, assertTeamStatisticsAccess, performanceLinkedRecords, filter } from '@/lib/performanceStore.server'
import { collectFirestorePages, readFirestoreReferences } from '@/lib/platform/firestoreQueries.server'
import { NextResponse } from 'next/server';
import { getAuthAndDatabase } from '@/lib/auth';
import { attendanceReportTrend } from '@/lib/client/reportTrends';
import { getDateKeyInTimezone, getDateTimePartsInTimezone, getTodayDateString } from '@/lib/timezone';

/**
 * GET /api/performance/attendance-stats
 * Get comprehensive attendance statistics for performance reports
 * 
 * Returns:
 * - Attendance rate (present days / working days)
 * - Punctuality rate (on-time arrivals / total arrivals)
 * - Average working hours
 * - Late arrivals count
 * - Early departures count
 * - Attendance by day of week (for heat maps)
 */
export async function GET(request) {
  try {
    const auth = await getAuthAndDatabase(request);
    if (!auth.success) {
      return NextResponse.json({ message: auth.message }, { status: 401 });
    }

    const { user } = auth
    const database = await performanceDatabase(auth)
    const { searchParams } = new URL(request.url);

    // Parse date range
    await assertTeamStatisticsAccess(database, user)
    const employeeId = user.employeeId?._id || user.employeeId
    const employee = employeeId ? await database.get('employees', String(employeeId)) : null
    const { company, timezone: companyTimezone } = await companyClock(database, employee, user)
    const currentYear = getDateTimePartsInTimezone(new Date(), companyTimezone).year;
    const startDate = searchParams.get('startDate') || `${currentYear}-01-01`;
    const endDate = searchParams.get('endDate') || getTodayDateString(companyTimezone);
    const departmentFilter = searchParams.get('department');
    const departmentsFilter = searchParams.get('departments'); // Comma-separated list of department IDs

    const { start, end } = performanceDates(searchParams, new Date(startDate), new Date(endDate))
    const rangeStart = startDate.length === 10 ? getStartOfDayInTimezone(startDate, companyTimezone) : start
    const rangeEnd = endDate.length === 10 ? getEndOfDayInTimezone(endDate, companyTimezone) : end
    const employees = await performanceEmployees(database, user, searchParams)
    const holidays = await collectFirestorePages(database, 'holidays', { filters: [filter('date', rangeStart, '>='), filter('date', rangeEnd, '<=')] })

    const employeeIds = employees.map(e => e._id);
    const holidayDates = new Set(holidays.map(h => getDateKeyInTimezone(h.date, companyTimezone)));
    
    // Company working hours settings
    const workingDays = company?.workingHours?.workingDays || ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
    const shiftStart = company?.workingHours?.shiftStart || '09:00';
    const shiftEnd = company?.workingHours?.shiftEnd || '18:00';
    const expectedHoursPerDay = 8;
    const gracePeriodMinutes = company?.attendanceSettings?.gracePeriod || 15;
    
    // Parse shift times for late arrival calculation
    const [shiftStartHour, shiftStartMin] = shiftStart.split(':').map(Number);
    const shiftStartTotalMinutes = shiftStartHour * 60 + shiftStartMin + gracePeriodMinutes;
    
    // Helper function to check if checkIn time is late (for historical data without checkInStatus)
    const isCheckInLate = (checkInDate) => {
      if (!checkInDate) return false;
      
      const { hour, minute } = getDateTimePartsInTimezone(checkInDate, companyTimezone)
      const checkInTotalMinutes = hour * 60 + minute;
      
      return checkInTotalMinutes > shiftStartTotalMinutes;
    };

    // Get all attendance records in date range
    const attendanceRecords = await scopedPerformanceRecords(database, 'attendances', employees, [filter('date', rangeStart, '>='), filter('date', rangeEnd, '<=')]);

    // Calculate working days for each employee (respecting joining date)
    const dayNameMap = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    
    const calculateWorkingDays = (empJoiningDate) => {
      const effectiveStart = empJoiningDate && new Date(empJoiningDate) > new Date(startDate) 
        ? new Date(empJoiningDate) 
        : new Date(startDate);
      const end = new Date(endDate);
      
      let count = 0;
      const current = new Date(effectiveStart);
      
      while (current <= end) {
        const dayName = dayNameMap[current.getUTCDay()];
        const dateStr = current.toISOString().slice(0, 10);
        
        if (workingDays.includes(dayName) && !holidayDates.has(dateStr)) {
          count++;
        }
        current.setUTCDate(current.getUTCDate() + 1);
      }
      
      return count;
    };

    // Aggregate stats
    let totalWorkingDays = 0;
    let totalPresentDays = 0;
    let totalHalfDays = 0;
    let totalExplicitAbsentDays = 0;
    let totalLateArrivals = 0;
    let totalEarlyDepartures = 0;
    let totalWorkingHours = 0;
    let recordsWithHours = 0;
    let totalRecordCount = 0;
    
    // Day of week breakdown
    const dayOfWeekStats = {
      monday: { present: 0, absent: 0, late: 0, total: 0 },
      tuesday: { present: 0, absent: 0, late: 0, total: 0 },
      wednesday: { present: 0, absent: 0, late: 0, total: 0 },
      thursday: { present: 0, absent: 0, late: 0, total: 0 },
      friday: { present: 0, absent: 0, late: 0, total: 0 },
      saturday: { present: 0, absent: 0, late: 0, total: 0 },
      sunday: { present: 0, absent: 0, late: 0, total: 0 }
    };

    // Department breakdown
    const departmentStats = {};

    // Employee-level stats
    const employeeStats = {};

    employees.forEach(emp => {
      const empId = emp._id.toString();
      const workingDaysForEmp = calculateWorkingDays(emp.dateOfJoining);
      totalWorkingDays += workingDaysForEmp;
      
      const deptId = emp.department?.toString() || 'unknown';
      if (!departmentStats[deptId]) {
        departmentStats[deptId] = {
          workingDays: 0,
          presentDays: 0,
          halfDays: 0,
          absentDays: 0,
          lateArrivals: 0,
          totalHours: 0,
          hoursCount: 0,
          employeeCount: 0,
          recordCount: 0
        };
      }
      departmentStats[deptId].workingDays += workingDaysForEmp;
      departmentStats[deptId].employeeCount++;
      
      employeeStats[empId] = {
        name: `${emp.firstName} ${emp.lastName}`,
        department: deptId,
        workingDays: workingDaysForEmp,
        presentDays: 0,
        halfDays: 0,
        absentDays: 0,
        lateArrivals: 0,
        totalHours: 0,
        hoursCount: 0,
        recordCount: 0
      };
    });

    // Process attendance records
    attendanceRecords.forEach(record => {
      const empId = record.employee?.toString();
      const empStat = employeeStats[empId];
      if (!empStat) return;
      
      empStat.recordCount++;
      totalRecordCount++;
      
      const deptStat = departmentStats[empStat.department];
      if (deptStat) deptStat.recordCount++;
      
      const recordDate = new Date(record.date);
      const dayName = getDayNameInTimezone(recordDate, companyTimezone);
      
      // Count by status
      // Note: status field values are: 'present', 'half-day', 'absent', 'in-progress', 'on-leave'
      // 'late' is stored in checkInStatus field, not status field
      if (record.status === 'present' || record.status === 'in-progress') {
        totalPresentDays++;
        empStat.presentDays++;
        if (deptStat) deptStat.presentDays++;
        dayOfWeekStats[dayName].present++;
      } else if (record.status === 'half-day') {
        totalHalfDays++;
        empStat.halfDays++;
        if (deptStat) deptStat.halfDays++;
        dayOfWeekStats[dayName].present += 0.5;
      } else if (record.status === 'absent') {
        totalExplicitAbsentDays++;
        empStat.absentDays++;
        if (deptStat) deptStat.absentDays++;
        dayOfWeekStats[dayName].absent++;
      }
      
      dayOfWeekStats[dayName].total++;
      
      // Check for late arrival - use checkInStatus field for accuracy
      // checkInStatus tracks late check-in specifically, while status is overall day status
      // Also calculate from checkIn timestamp for historical records without checkInStatus
      const isLateFromStatus = record.checkInStatus === 'late';
      const isLateFromCheckIn = !record.checkInStatus && record.checkIn && isCheckInLate(record.checkIn);
      const isLateArrival = isLateFromStatus || isLateFromCheckIn;
      
      if (isLateArrival) {
        totalLateArrivals++;
        empStat.lateArrivals++;
        if (deptStat) deptStat.lateArrivals++;
        dayOfWeekStats[dayName].late++;
      }
      
      // Check for early departure using checkOutStatus or work hours
      // Note: status is never 'late', use checkOutStatus for early departure
      if ((record.status === 'present' || record.status === 'in-progress') && 
          (record.checkOutStatus === 'early' || (record.workHours && record.workHours < (expectedHoursPerDay * 0.8125)))) {
        totalEarlyDepartures++;
        empStat.earlyDepartures = (empStat.earlyDepartures || 0) + 1;
        if (deptStat) deptStat.earlyDepartures = (deptStat.earlyDepartures || 0) + 1;
      }
      
      // Track working hours
      if (record.workHours && record.workHours > 0) {
        totalWorkingHours += record.workHours;
        recordsWithHours++;
        empStat.totalHours += record.workHours;
        empStat.hoursCount++;
        if (deptStat) {
          deptStat.totalHours += record.workHours;
          deptStat.hoursCount++;
        }
      }
    });
    
    // Calculate missing days (working days with no record) as effective absences
    const totalMissingDays = Math.max(0, totalWorkingDays - totalRecordCount);
    const totalAbsentDays = totalExplicitAbsentDays + totalMissingDays;

    // Calculate final metrics
    // Attendance rate includes late arrivals (they showed up)
    const attendanceRate = totalWorkingDays > 0 
      ? Math.round(((totalPresentDays + (totalHalfDays * 0.5)) / totalWorkingDays) * 100) 
      : 0;
    
    // Punctuality rate: considers both on-time arrival AND completing full work hours
    // Formula: (Total work instances - Late arrivals - Early departures) / Total work instances * 100
    const totalWorkInstances = totalPresentDays + totalHalfDays;
    const punctualityDeductions = totalLateArrivals + totalEarlyDepartures;
    const punctualInstances = Math.max(0, totalWorkInstances - punctualityDeductions);
    const punctualityRate = totalWorkInstances > 0
      ? Math.round((punctualInstances / totalWorkInstances) * 100)
      : 0; // If no one worked, punctuality should be 0%
    
    const avgWorkingHours = recordsWithHours > 0
      ? (totalWorkingHours / recordsWithHours).toFixed(1)
      : '0.0';
    
    const utilizationRate = recordsWithHours > 0
      ? Math.round((totalWorkingHours / (recordsWithHours * expectedHoursPerDay)) * 100)
      : 0;

    // Process department stats - calculate effective absent (including missing days)
    const departmentBreakdown = Object.entries(departmentStats).map(([deptId, stats]) => {
      const deptMissingDays = Math.max(0, stats.workingDays - (stats.recordCount || 0));
      const deptEffectiveAbsent = stats.absentDays + deptMissingDays;
      return {
        departmentId: deptId,
        employeeCount: stats.employeeCount,
        attendanceRate: stats.workingDays > 0 
          ? Math.round(((stats.presentDays + (stats.halfDays * 0.5)) / stats.workingDays) * 100)
          : 0,
        punctualityRate: (stats.presentDays + stats.halfDays) > 0
          ? Math.round((((stats.presentDays + stats.halfDays) - stats.lateArrivals - (stats.earlyDepartures || 0)) / (stats.presentDays + stats.halfDays)) * 100)
          : 0,
        avgWorkingHours: stats.hoursCount > 0 ? (stats.totalHours / stats.hoursCount).toFixed(1) : '0.0',
        absentDays: deptEffectiveAbsent
      };
    });

    // Process employee stats for top/bottom performers - calculate effective absent
    const employeeBreakdown = Object.entries(employeeStats).map(([empId, stats]) => {
      const empMissingDays = Math.max(0, stats.workingDays - (stats.recordCount || 0));
      const empEffectiveAbsent = stats.absentDays + empMissingDays;
      return {
        employeeId: empId,
        name: stats.name,
        attendanceRate: stats.workingDays > 0
          ? Math.round(((stats.presentDays + (stats.halfDays * 0.5)) / stats.workingDays) * 100)
          : 0,
        punctualityRate: (stats.presentDays + stats.halfDays) > 0
          ? Math.round((((stats.presentDays + stats.halfDays) - stats.lateArrivals - (stats.earlyDepartures || 0)) / (stats.presentDays + stats.halfDays)) * 100)
          : 0,
        avgWorkingHours: stats.hoursCount > 0 ? parseFloat((stats.totalHours / stats.hoursCount).toFixed(1)) : 0,
        lateArrivals: stats.lateArrivals,
        presentDays: stats.presentDays,
        absentDays: empEffectiveAbsent,
        expectedDays: stats.workingDays
      };
    }).sort((a, b) => b.attendanceRate - a.attendanceRate);

    // Day of week breakdown for heat map
    const dayOfWeekBreakdown = Object.entries(dayOfWeekStats)
      .filter(([day]) => workingDays.includes(day))
      .map(([day, stats]) => ({
        day: day.charAt(0).toUpperCase() + day.slice(1),
        attendanceRate: stats.total > 0 ? Math.round((stats.present / stats.total) * 100) : 0,
        lateRate: stats.total > 0 ? Math.round((stats.late / stats.total) * 100) : 0,
        present: Math.round(stats.present),
        absent: stats.absent,
        total: stats.total
      }));

    return NextResponse.json({
      success: true,
      data: {
        summary: {
          totalEmployees: employees.length,
          totalWorkingDays,
          presentDays: totalPresentDays,
          halfDays: totalHalfDays,
          absentDays: totalAbsentDays,
          lateArrivals: totalLateArrivals,
          earlyDepartures: totalEarlyDepartures,
          attendanceRate,
          punctualityRate,
          avgWorkingHours: parseFloat(avgWorkingHours),
          utilizationRate,
          expectedHoursPerDay
        },
        departmentBreakdown,
        employeeBreakdown,
        dayOfWeekBreakdown,
        dailyTrend: attendanceReportTrend(attendanceRecords),
        dateRange: { startDate, endDate }
      }
    });

  } catch (error) {
    console.error('Attendance stats error:', error);
    return NextResponse.json({
      success: false,
      message: 'Failed to fetch attendance stats',
      error: error.message
    }, { status: error.status || 500 });
  }
}
