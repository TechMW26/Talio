import { fireEvent, render, screen } from '@testing-library/react'
import { PhoneLeaveBalances, PhoneLeaveCard, PhoneRequestTotals } from '@/components/leave/PhoneLeave'
import KanbanBoard from '@/components/tasks/KanbanBoard'
import TaskToolbar from '@/components/tasks/TaskToolbar'

jest.mock('@/hooks/useDashboardViewport', () => () => 'phone')

test('leave balances distinguish exhausted, unmetered and unallocated leave', () => {
  const { rerender } = render(<PhoneLeaveBalances balances={[
    { _id: 'sick', leaveType: { name: 'Sick leave' }, available: 0, used: 2, total: 2 },
    { _id: 'unpaid', leaveType: { name: 'Unpaid' }, available: null, used: 0, total: 0 },
  ]} />)
  expect(screen.getByText('0')).toHaveAttribute('data-empty', 'true')
  expect(screen.getByText('—')).toBeInTheDocument()
  rerender(<PhoneLeaveBalances balances={[]} />)
  expect(screen.getByText('No leave balance allocated')).toBeInTheDocument()
})

test('request totals are filters that can be collapsed without resetting the selection', () => {
  const filter = jest.fn()
  render(<PhoneRequestTotals leaves={[{ status: 'pending' }, { status: 'approved' }]} filter="pending" onFilter={filter} />)
  const toggle = screen.getByRole('button', { name: 'Request totals' })
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  expect(screen.getByRole('button', { name: /1 Pending/ })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: /2 All Requests/ }))
  expect(filter).toHaveBeenCalledWith('all')
})

test('half-day request cards keep review and cancellation separate', () => {
  const onView = jest.fn(), onCancel = jest.fn()
  const props = { leave: { isHalfDay: true, status: 'pending' }, formatDate: String, onView }
  const { rerender } = render(<PhoneLeaveCard {...props} />)
  expect(screen.getByText('Half day')).toBeInTheDocument()
  expect(screen.queryByText('Cancel leave')).toBeNull()
  fireEvent.click(screen.getByText('View details'))
  rerender(<PhoneLeaveCard {...props} onCancel={onCancel} />)
  fireEvent.click(screen.getByText('Cancel leave'))
  expect(onView).toHaveBeenCalledTimes(1)
  expect(onCancel).toHaveBeenCalledTimes(1)
})

test('phone task controls expose filters, breakdown and the alternate view', () => {
  const setView = jest.fn()
  render(<TaskToolbar view="kanban" setView={setView} counts={{ Total: 1 }} projects={[]}
    filters={{ status: 'all', project: 'all', priority: 'all' }} month="February" />)
  expect(screen.getByText('1 task')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Filters'))
  expect(screen.getByLabelText('Filter by project')).toBeVisible()
  expect(screen.getByText('Total')).not.toBeVisible()
  fireEvent.click(screen.getByText('Breakdown'))
  expect(screen.getByText('Total')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'List' }))
  expect(setView).toHaveBeenCalledWith('list')
})

test('board delete requests confirmation without opening the task', () => {
  const task = { _id: 'demo', title: 'Review design', status: 'todo' }
  const onTaskClick = jest.fn(), requestDelete = jest.fn()
  const { rerender } = render(<KanbanBoard tasks={[task]} onTaskClick={onTaskClick} />)
  expect(screen.queryByLabelText('Delete Review design')).toBeNull()
  rerender(<KanbanBoard tasks={[task]} onTaskClick={onTaskClick} onDelete={requestDelete} />)
  fireEvent.click(screen.getByLabelText('Delete Review design'))
  expect(requestDelete).toHaveBeenCalledWith(task)
  expect(onTaskClick).not.toHaveBeenCalled()
})
