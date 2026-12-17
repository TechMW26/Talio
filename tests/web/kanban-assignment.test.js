import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
import KanbanBoard from '@/components/tasks/KanbanBoard'

const task = {
  _id: 'task', title: 'Check the design', status: 'in-progress',
  assignees: [
    { user: { _id: 'me', firstName: 'Sam' }, assignmentStatus: 'pending' },
    { user: 'other', assignmentStatus: 'accepted' },
  ],
}

test('project task: only my pending assignment has buttons and cannot be dragged even if a teammate accepted', () => {
  const onRespondAssignment = jest.fn(), onTaskClick = jest.fn()
  const props = { tasks: [task], onRespondAssignment, onTaskClick, onStatusChange: jest.fn() }
  const { rerender } = render(<KanbanBoard {...props} currentEmployeeId="me" />)
  const card = within(screen.getByRole('region', { name: 'In Progress' })).getByRole('article')
  expect(card).toHaveAttribute('draggable', 'false')
  expect(screen.queryByRole('button', { name: /Move / })).not.toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: 'Accept' }))
  expect(onRespondAssignment).toHaveBeenCalledWith(task, { action: 'accept' })
  expect(onTaskClick).not.toHaveBeenCalled()
  rerender(<KanbanBoard {...props} currentEmployeeId="me" respondingTo="task" />)
  expect(screen.getByRole('button', { name: 'Accepting…' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled()
  rerender(<KanbanBoard {...props} currentEmployeeId="other" />)
  expect(screen.queryByRole('group')).not.toBeInTheDocument()
  expect(screen.getByRole('article')).toHaveAttribute('draggable', 'true')
  rerender(<KanbanBoard {...props} currentEmployeeId="manager" />)
  expect(screen.queryByRole('group')).not.toBeInTheDocument()
})

test('personal task: unknown project status stays visible, inline rejection preserves the reason on error', async () => {
  const personal = { ...task, assignees: [], assignmentStatus: 'pending', status: 'qa' }
  const respond = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const open = jest.fn()
  render(<KanbanBoard tasks={[personal]} onRespondAssignment={respond} onTaskClick={open} />)
  expect(within(screen.getByRole('region', { name: 'To Do' })).getByText(/Pending acceptance · qa/)).toBeInTheDocument()
  const click = name => fireEvent.click(screen.getByRole('button', { name }))
  click('Reject')
  const reason = screen.getByRole('textbox', { name: 'Reason for rejection' })
  fireEvent.change(reason, { target: { value: '  ' } })
  expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled()
  fireEvent.change(reason, { target: { value: '  Out of office  ' } })
  click('Confirm')
  await waitFor(() => expect(respond).toHaveBeenCalledWith(personal, { action: 'reject', reason: 'Out of office' }))
  expect(reason).toHaveValue('  Out of office  ')
  click('Confirm')
  await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument())
  click('Reject')
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(respond).toHaveBeenCalledTimes(2)
  expect(open).not.toHaveBeenCalled()
})

test('a project-only column and its user ID based invitation are preserved', () => {
  const assigned = { ...task, status: 'qa', assignees: [{ user: 'me', assignmentStatus: 'pending' }] }
  render(<KanbanBoard tasks={[assigned]} currentEmployeeId="me" statusColumns={[{ key: 'qa', label: 'QA' }]} onRespondAssignment={jest.fn()} />)
  expect(within(screen.getByRole('region', { name: 'QA' })).getByRole('button', { name: 'Accept' })).toBeEnabled()
})

test('acceptance unlocks the milestone review flow, not a direct status update', () => {
  const props = { currentEmployeeId: 'me', onStatusChange: jest.fn(), onRespondAssignment: jest.fn() }
  const assigned = { ...task, subtasks: [{ _id: 'first', title: 'Draft', completed: false }] }
  const { rerender } = render(<KanbanBoard {...props} tasks={[assigned]} />)
  expect(screen.queryByRole('button', { name: /Move / })).toBeNull()
  const accepted = { ...assigned, assignees: [{ user: 'me', assignmentStatus: 'accepted' }] }
  rerender(<KanbanBoard {...props} tasks={[accepted]} />)
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Move Check the design' }))
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  expect(screen.getByText('Draft')).toBeInTheDocument()
  expect(props.onStatusChange).not.toHaveBeenCalled()
})
