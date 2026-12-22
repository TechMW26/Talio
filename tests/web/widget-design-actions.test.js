import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import KPIStatsWidget from '@/components/widgets/KPIStatsWidget'
import LeaveRequestsWidget from '@/components/widgets/LeaveRequestsWidget'
import QuickActionsWidget from '@/components/widgets/QuickActionsWidget'
import ProjectTasksWidget from '@/components/dashboards/ProjectTasksWidget'
import TodayTasksWidget from '@/components/widgets/TodayTasksWidget'
import MyHelpdeskWidget from '@/components/widgets/MyHelpdeskWidget'
import MyExpensesWidget from '@/components/widgets/MyExpensesWidget'
import AnnouncementsWidget from '@/components/widgets/AnnouncementsWidget'
import PoliciesWidget from '@/components/widgets/PoliciesWidget'
const push = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
jest.mock('@/contexts/CompanyFeaturesContext', () => ({ useCompanyFeatures: () => ({ isFeatureEnabled: key => key !== 'payroll' }) }))
jest.mock('@heroui/react', () => ({
  Card: ({ children, isPressable, onPress, className, ...props }) => isPressable
    ? <button className={className} onClick={onPress}>{children}</button>
    : <div className={className}>{children}</div>,
  CardBody: ({ children }) => <div>{children}</div>,
  Button: ({ children, onPress, className, 'aria-label': label }) => <button className={className} aria-label={label} onClick={onPress}>{children}</button>,
  Chip: ({ children }) => <span>{children}</span>,
  Avatar: ({ name }) => <span>{name}</span>,
  ScrollShadow: ({ children }) => <div>{children}</div>,
  Modal: () => null,
  Skeleton: () => null,
}))
beforeEach(() => jest.clearAllMocks())
test.each([MyHelpdeskWidget, MyExpensesWidget, AnnouncementsWidget, PoliciesWidget])('%p keeps the extra preview rows supplied by the dashboard', Widget => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ _id: String(i), category: 'Row ' + i, title: 'Row ' + i, createdAt: '2026-11-10' }))
  render(<Widget initialData={rows} />)
  expect(screen.getByText('Row 7')).toBeVisible()
})
test('restyled statistics retain navigation and values', () => {
  render(<KPIStatsWidget statsData={[{ title: 'Employees', value: 170, href: '/dashboard/employees', icon: () => <svg /> }]} />)
  fireEvent.click(screen.getByRole('button', { name: 'Employees 170 Open details' }))
  expect(push).toHaveBeenCalledWith('/dashboard/employees')
})
test('restyled leave rows preserve approve and reject handlers', () => {
  const onApprove = jest.fn(), onReject = jest.fn()
  render(<LeaveRequestsWidget leaveRequests={[{ _id: 'leave-1', employee: { firstName: 'Test', lastName: 'Person' }, status: 'pending', numberOfDays: 2, leaveType: { name: 'Annual' } }]} onApprove={onApprove} onReject={onReject} />)
  fireEvent.click(screen.getByLabelText('Approve'))
  fireEvent.click(screen.getByLabelText('Reject'))
  expect(onApprove).toHaveBeenCalledWith('leave-1')
  expect(onReject).toHaveBeenCalledWith('leave-1')
})
test('quick action cards preserve feature restrictions and destination', () => {
  render(<QuickActionsWidget />)
  expect(screen.queryByText('Payroll')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('Request Leave'))
  expect(push).toHaveBeenCalledWith('/dashboard/leave/requests')
})

test('quick actions are standalone buttons, not flattened widget cards', () => {
  render(<QuickActionsWidget />)
  for (const [label, path] of [
    ['Request Leave', 'leave/requests'], ['My Tasks', 'projects'], ['Travel Request', 'travel'],
    ['Documents', 'documents'], ['My Profile', 'profile'],
  ]) {
    const button = screen.getByRole('button', { name: label })
    expect(button).not.toHaveAttribute('data-widget-card')
    expect(button).toHaveAttribute('type', 'button')
    expect(button.querySelector('svg')).toBeNull()
    fireEvent.click(button)
    expect(push).toHaveBeenLastCalledWith('/dashboard/' + path)
  }
})

test('project tasks keep text status and dates without repeated icons or orphan separators', async () => {
  const previousFetch = global.fetch
  global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ success: true, data: [
    { _id: 'a', title: 'Review launch plan', status: 'todo', dueDate: '2020-01-02' },
    { _id: 'b', title: 'Prepare budget', status: 'completed', priority: 'low', project: { name: 'Launch' } },
  ] }) })
  try {
    const { container } = render(<ProjectTasksWidget />)
    await screen.findByText('Review launch plan')
    for (const label of ['To Do', 'Completed', 'low', 'Launch', 'Prepare budget']) {
      expect(screen.getByText(label)).toBeVisible()
    }
    expect(screen.getByText(/^Overdue /)).toBeVisible()
    expect(container).not.toHaveTextContent('•')
    expect(container.querySelector('svg')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View All' }))
    expect(push).toHaveBeenCalledWith('/dashboard/projects/my-tasks')
  } finally {
    global.fetch = previousFetch
  }
})

test('pending assignments retain both named icon-only actions', async () => {
  const previousFetch = global.fetch
  global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ success: true, data: [
    { _id: 'a', title: 'Draft brief', assignmentStatus: 'pending' },
  ] }) })
  try {
    render(<ProjectTasksWidget />)
    await screen.findByText('Pending Acceptance')
    for (const action of ['Accept', 'Reject']) {
      const button = screen.getByRole('button', { name: action + ' assignment: Draft brief' })
      expect(button.querySelector('svg')).not.toBeNull()
    }
  } finally {
    global.fetch = previousFetch
  }
})

test('today’s tasks use readable progress and status rather than an always-running spinner', async () => {
  const previousFetch = global.fetch
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [
    { _id: 'a', title: 'Review notes', status: 'in_progress', progress: 50 },
  ] }) })
  try {
    const { container } = render(<TodayTasksWidget />)
    expect(await screen.findByText('Review notes')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Review notes' })).toHaveAttribute('href', '/dashboard/projects/my-tasks?task=a')
    expect(global.fetch).toHaveBeenCalledWith('/api/projects/my-tasks?view=due-today&timeZone=Asia%2FKolkata&limit=5', expect.anything())
    expect(screen.getByText('in progress')).toBeVisible()
    expect(screen.getByText('50% complete')).toBeVisible()
    expect(container.querySelector('svg')).toBeNull()
  } finally {
    global.fetch = previousFetch
  }
})
