import { act, fireEvent, render, screen, within } from '@testing-library/react'
import CustomizableDashboard from '@/components/dashboard/CustomizableDashboard'
import CheckInOutWidget from '@/components/widgets/CheckInOutWidget'
import DayCompass from '@/components/widgets/DayCompass'
import useAuthedSWR from '@/hooks/useAuthedSWR'

jest.mock('@/hooks/useAuthedSWR', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/components/ui/fernly', () => ({}))
jest.mock('@/components/dashboard/ActionableInsights', () => function MockQuickTools() {
  return <div>Focus timer</div>
})

const button = name => screen.getByRole('button', { name })
const base = {
  compact: true,
  onClockIn: jest.fn(),
  onClockOut: jest.fn(),
  companySettings: { timezone: 'Asia/Kolkata', workingHours: { checkInTime: '09:00', checkOutTime: '17:00', fullDayHours: 7 } },
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers()
  jest.setSystemTime(new Date('2026-12-20T08:00:00Z'))
})
afterEach(() => jest.useRealTimers())

describe('mobile quick dial and activity', () => {
  const profile = { _id: 'u1', employeeId: { _id: 'e1' }, role: 'employee', databaseName: 'workspace-a' }
  const features = { gpsAttendance: true, projects: true, teamChat: true, calendar: true, leaveManagement: true }
  const props = { compact: true, profile, features, timeZone: 'Asia/Kolkata', widgetComponents: {
    'today-tasks': <p>My deadlines</p>, 'leave-balance': <p>My leave</p>, 'attendance-summary': <p>My time</p>,
  } }
  const dials = () => screen.getByRole('group', { name: 'Shortcuts' })
  const editor = () => within(screen.getByRole('dialog', { name: 'Edit quick dial' }))
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false; fireEvent(this, new Event('close')) }
    useAuthedSWR.mockReturnValue({ isLoading: true })
  })
  afterEach(() => {
    delete HTMLDialogElement.prototype.showModal
    delete HTMLDialogElement.prototype.close
    localStorage.clear()
    useAuthedSWR.mockReset()
  })

  test('four dials: cancel on scroll, hold to edit, then restore only for this user and workspace', () => {
    const view = render(<CustomizableDashboard {...props} />)
    expect(dials().children).toHaveLength(4)
    const tasks = button('Tasks')
    fireEvent.pointerDown(tasks)
    fireEvent.pointerCancel(tasks)
    act(() => jest.advanceTimersByTime(550))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.pointerDown(tasks)
    act(() => jest.advanceTimersByTime(510))
    fireEvent.pointerUp(tasks)
    fireEvent.click(tasks, { detail: 1 })
    expect(screen.queryByText('My deadlines')).toBeNull()
    fireEvent.change(editor().getByRole('searchbox'), { target: { value: 'chat' } })
    fireEvent.click(editor().getByRole('button', { name: 'Chat' }))
    expect(dials().firstChild).toHaveAttribute('href', '/dashboard/chat')
    expect(screen.getByText("Today's Tasks")).toBeInTheDocument()
    for (const changed of [{ _id: 'u2' }, { databaseName: 'workspace-b' }, { permissions: {} }]) {
      view.rerender(<CustomizableDashboard {...props} profile={{ ...profile, ...changed }} />)
      expect(dials().firstChild).toHaveTextContent('Tasks')
    }
    view.rerender(<CustomizableDashboard {...props} tablet />)
    expect(dials().firstChild).toHaveAttribute('href', '/dashboard/chat')
    view.rerender(<CustomizableDashboard {...props} features={{ ...features, teamChat: false }} />)
    expect(dials().firstChild).toHaveTextContent('Tasks')
  })

  test('Edit can swap positions without a gesture or duplicate, and unpinned tools remain accessible', () => {
    render(<CustomizableDashboard {...props} tablet />)
    fireEvent.click(button('Edit quick dial'))
    fireEvent.click(editor().getByRole('button', { name: 'Leave Balance Swap' }))
    expect(dials().firstChild).toHaveTextContent('Leave')
    expect(dials().children[1]).toHaveTextContent('Tasks')
    fireEvent.click(button('Edit quick dial'))
    fireEvent.click(editor().getByRole('button', { name: 'Tools' }))
    fireEvent.click(editor().getByRole('button', { name: 'Chat' }))
    expect(dials().lastChild).toHaveAttribute('href', '/dashboard/chat')
    fireEvent.click(button('Quick tools'))
    expect(screen.getByText('Focus timer')).toBeVisible()
  })

  test('graphs link to real pages and use only recorded days and open deadlines in the local week ahead', () => {
    useAuthedSWR.mockImplementation(url => ({ data: { data: url.includes('attendance')
      ? { presentDays: 4, absentDays: 1, lateDays: 2, month: 'December' }
      : [
        { _id: '1', dueDate: '2026-12-20T19:00:00Z' },
        { _id: '2', dueDate: '2026-12-20T12:00:00Z', status: 'completed' },
        { _id: '3', dueDate: '2026-12-26T19:00:00Z' },
        { _id: '4', dueDate: '2026-12-20T04:00:00Z' },
      ] } }))
    render(<CustomizableDashboard {...props} />)
    expect(screen.getByRole('link', { name: /Attendance.*80%/ })).toHaveAttribute('href', '/dashboard/attendance')
    expect(screen.getByRole('img', { name: /Sun: 0, Mon: 1/ })).toBeVisible()
    expect(screen.getByRole('link', { name: /1 due/ })).toHaveAttribute('href', '/dashboard/projects/my-tasks')
    expect(screen.getByRole('link', { name: 'Apply for leave' })).toHaveAttribute('href', '/dashboard/leave/apply')
  })

  test('empty, unavailable and disabled feeds are not shown as a zero score', () => {
    const mutate = jest.fn()
    useAuthedSWR.mockImplementation(url => url.includes('attendance')
      ? { data: { data: { presentDays: 0, absentDays: 0 } } }
      : { error: new Error('offline'), mutate })
    const view = render(<CustomizableDashboard {...props} />)
    expect(screen.getByText(/No records/)).toBeVisible()
    expect(screen.queryByText('0%')).toBeNull()
    fireEvent.click(button('Retry deadlines'))
    expect(mutate).toHaveBeenCalledTimes(1)
    useAuthedSWR.mockClear()
    view.rerender(<CustomizableDashboard {...props} features={{ ...features, gpsAttendance: false, projects: false }} />)
    expect(useAuthedSWR).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('My activity')).toBeNull()
  })
})

test('only offers the next punch, reflects confirmed time and stops after checkout', () => {
  const view = render(<CheckInOutWidget {...base} />)
  expect(screen.getByText(/9:00 am.*5:00 pm.*7h target/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Check out' })).toBeNull()
  fireEvent.click(button('Check in'))
  expect(base.onClockIn).toHaveBeenCalledTimes(1)
  const entered = { checkIn: '2026-12-20T05:00:00Z' }
  view.rerender(<CheckInOutWidget {...base} todayAttendance={entered} />)
  expect(screen.getByText(/10:30 am.*4h 0m left/)).toBeInTheDocument()
  act(() => jest.advanceTimersByTime(60000))
  expect(screen.getByText(/3h 1m/)).toBeInTheDocument()
  fireEvent.click(button('Check out'))
  expect(base.onClockOut).toHaveBeenCalledTimes(1)
  view.rerender(<CheckInOutWidget {...base} todayAttendance={{ ...entered, checkOut: '2026-12-20T08:01:00Z', workHours: 2.5 }} />)
  expect(screen.getByText(/2h 30m/)).toBeInTheDocument()
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByRole('link', { name: 'View attendance' })).toHaveAttribute('href', '/dashboard/attendance')
})

test('loading and failed attendance cannot be mistaken for a fresh day, and GPS retry stays available', () => {
  const view = render(<CheckInOutWidget {...base} attendancePending />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading attendance')
  view.rerender(<CheckInOutWidget {...base} attendancePending attendanceError />)
  expect(screen.getByRole('status')).toHaveTextContent('Attendance unavailable')
  expect(screen.queryByRole('button')).toBeNull()
  view.rerender(<CheckInOutWidget {...base} attendanceLoading />)
  expect(button('Saving…')).toBeDisabled()
  view.rerender(<CheckInOutWidget {...base} locationLoading />)
  expect(button('Getting location…')).toBeDisabled()
  const retry = jest.fn()
  view.rerender(<CheckInOutWidget {...base} geofence={{ enabled: true }} permissionStatus="denied" onRetryLocation={retry} />)
  fireEvent.click(button('Retry'))
  expect(retry).toHaveBeenCalledTimes(1)
  expect(base.onClockIn).not.toHaveBeenCalled()
})

test('compact shortcuts and grouped rows mount only allowed widgets and return focus', () => {
  const widgetComponents = {
    'today-tasks': <p>My deadlines</p>, 'team-attendance': <p>Staff clock</p>,
    'my-assets': <p>My equipment</p>, 'leave-balance': <p>Leave counts</p>,
  }
  const view = render(<CustomizableDashboard compact userRole="employee" widgetComponents={widgetComponents} />)
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.queryByText('Team')).toBeNull()
  expect(screen.queryByText('My deadlines')).toBeNull()
  const tasks = button('Tasks')
  fireEvent.click(tasks)
  expect(screen.getByText('My deadlines')).toBeVisible()
  fireEvent.click(button('Back to home'))
  expect(tasks).toHaveFocus()
  fireEvent.click(screen.getByText('Reports & workspace'))
  fireEvent.click(screen.getByText('My Assets'))
  expect(screen.getByText('My equipment')).toBeVisible()
  fireEvent.click(button('Back to home'))
  fireEvent.click(button('Tools'))
  expect(screen.getByText('Focus timer')).toBeVisible()
  fireEvent.click(button('Back to home'))
  view.rerender(<CustomizableDashboard compact userRole="admin" widgetComponents={widgetComponents} />)
  fireEvent.click(button('Team'))
  expect(screen.getByText('Staff clock')).toBeVisible()
  view.rerender(<CustomizableDashboard compact userRole="employee" widgetComponents={widgetComponents} />)
  expect(screen.queryByText('Staff clock')).toBeNull()
  expect(button('Tasks')).toBeVisible()
})

test('tablets expose permission-filtered links directly under both columns, with no duplicate shortcuts', () => {
  const widgetComponents = {
    'today-tasks': <p>My deadlines</p>, 'leave-balance': <p>Leave counts</p>,
    'team-attendance': <p>Staff clock</p>, 'my-assets': <p>My equipment</p>,
    'employee-directory': <p>My colleagues</p>, 'attendance-summary': <p>My time</p>,
  }
  const view = render(<CustomizableDashboard compact tablet userRole="admin" widgetComponents={widgetComponents} />)
  expect(view.container.querySelector('details')).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Tasks' })).toHaveLength(1)
  expect(screen.queryByText("Today's Tasks")).toBeNull()
  expect(button('My Assets')).toBeVisible()
  expect(button('Attendance Summary')).toBeVisible()
  fireEvent.click(button('Employee Directory'))
  expect(screen.getByText('My colleagues')).toBeVisible()
  fireEvent.click(button('Back to home'))
  expect(button('Employee Directory')).toHaveFocus()
  view.rerender(<CustomizableDashboard compact tablet userRole="employee" widgetComponents={widgetComponents} />)
  expect(screen.queryByRole('button', { name: 'Employee Directory' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Team' })).toBeNull()
})

test('compact agenda is a short, expandable list of direct task and meeting links', () => {
  useAuthedSWR.mockImplementation(url => ({ data: { data: url.includes('meetings')
    ? [{ _id: 'one', title: 'Daily sync', status: 'scheduled', scheduledStart: '2026-12-20T09:00:00Z' }]
    : [1, 2, 3].map(i => ({ _id: 't' + i, title: 'Task ' + i, dueDate: '2026-12-2' + i + 'T09:00:00Z' })),
  } }))
  const view = render(<DayCompass compact enabled meetingsEnabled />)
  expect(screen.getAllByRole('link')).toHaveLength(3)
  expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', '/dashboard/meetings/one')
  fireEvent.click(button('See all (4)'))
  expect(screen.getAllByRole('link')[3]).toHaveAttribute('href', '/dashboard/projects/my-tasks?task=t3')
  fireEvent.click(button('Show less'))
  expect(screen.getAllByRole('link')).toHaveLength(3)
  view.rerender(<DayCompass compact enabled meetingsEnabled previewCount={4} />)
  expect(screen.getAllByRole('link')).toHaveLength(4)
  expect(screen.queryByRole('button', { name: /See all/ })).toBeNull()
})
