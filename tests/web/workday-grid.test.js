import { render, screen, fireEvent, act } from '@testing-library/react'
import CheckInOutWidget from '@/components/widgets/CheckInOutWidget'
const base = { onClockIn: jest.fn(), onClockOut: jest.fn() }
beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-10-07T08:00:00Z')); jest.clearAllMocks() })
afterEach(() => jest.useRealTimers())

const workday = () => screen.getByRole('region', { name: 'Check in and out' })

test('only the next available action is offered, with a link to history', () => {
  render(<CheckInOutWidget {...base} />)
  expect(screen.getByRole('link', { name: 'History' })).toHaveAttribute('href', '/dashboard/attendance')
  expect(workday()).not.toHaveTextContent('target')
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }))
  expect(base.onClockIn).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Check out' })).toBeNull()
})

test('loading, failed and saving states prevent punches', () => {
  const view = render(<CheckInOutWidget {...base} attendancePending />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading attendance')
  expect(screen.queryByRole('button')).toBeNull()
  view.rerender(<CheckInOutWidget {...base} attendancePending attendanceError />)
  expect(screen.getByRole('status')).toHaveTextContent('Attendance unavailable')
  expect(screen.queryByRole('button')).toBeNull()
  view.rerender(<CheckInOutWidget {...base} attendanceLoading />)
  expect(screen.getByRole('button', { name: /Saving/ })).toBeDisabled()
})

test('live elapsed time updates by minute and stops at check-out', () => {
  const entered = { checkIn: '2026-10-07T06:30:00Z' }
  const view = render(<CheckInOutWidget {...base} todayAttendance={entered} />)
  expect(workday()).toHaveTextContent('1h 30m worked')
  act(() => jest.advanceTimersByTime(60000))
  expect(workday()).toHaveTextContent('1h 31m worked')
  fireEvent.click(screen.getByRole('button', { name: 'Check out' }))
  expect(base.onClockOut).toHaveBeenCalledTimes(1)
  view.rerender(<CheckInOutWidget {...base} todayAttendance={{ ...entered, checkOut: '2026-10-07T08:00:00Z' }} />)
  act(() => jest.advanceTimersByTime(60000))
  expect(workday()).toHaveTextContent('1h 30m worked')
  expect(workday()).toHaveTextContent('In 12:00 pm · Out 1:30 pm')
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByRole('link', { name: 'View attendance' })).toHaveAttribute('href', '/dashboard/attendance')
})

test('the clock and schedule use company settings and refresh on resume', () => {
  render(<CheckInOutWidget {...base} companySettings={{ timezone: 'Asia/Tokyo', workingHours: { checkInTime: '09:30', checkOutTime: '18:00', fullDayHours: 8 } }} />)
  expect(workday()).toHaveTextContent('5:00 pm')
  expect(workday()).toHaveTextContent('9:30 am – 6:00 pm · 8h target')
  jest.setSystemTime(new Date('2026-10-07T08:50:00Z'))
  fireEvent(document, new Event('visibilitychange'))
  expect(workday()).toHaveTextContent('5:50 pm')
})

test('invalid attendance and schedule times do not display invented values', () => {
  render(<CheckInOutWidget {...base} todayAttendance={{ checkIn: 'bad' }} companySettings={{ workingHours: { checkInTime: '25:00', checkOutTime: '18:70' } }} />)
  expect(workday()).toHaveTextContent('--:--')
  expect(workday()).not.toHaveTextContent(/NaN|Invalid Date|25:00|18:70|left/)
})
