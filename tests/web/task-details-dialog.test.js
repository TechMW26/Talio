import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import TaskDetailsDialog, { TaskDialogSurface } from '@/components/tasks/TaskDetailsDialog'
import { getBoardTaskStatuses } from '@/lib/taskStatusConfig'

const task = { title: 'Map the client journey', status: 'review', priority: 'medium', estimatedHours: 0 }
const stage = name => screen.getByRole('button', { name })
const props = {
  task, statuses: getBoardTaskStatuses(), canMove: true, canComplete: true, isHead: true, formatDate: date => date,
}

test('the active stage is explicit and zero-hour tasks have no stray number', () => {
  const change = jest.fn()
  render(<TaskDetailsDialog {...props} onChange={change} />)
  const dialog = screen.getByRole('dialog', { name: task.title })
  expect(dialog).toHaveFocus()
  expect(within(dialog).queryByText('0')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { pressed: true })).toBe(stage('Review'))
  expect(stage('Review')).toBeDisabled()
  fireEvent.click(stage('Review'))
  fireEvent.click(stage('In Progress'))
  expect(change.mock.calls).toEqual([['in-progress']])
})

test('custom stages follow board order and use keys, without exposing hidden statuses', () => {
  const change = jest.fn()
  const statuses = [...props.statuses]
  statuses.splice(2, 0, { key: 'qa', label: 'Quality check', color: 'teal' })
  render(<TaskDetailsDialog {...props} statuses={statuses} onChange={change} />)
  const buttons = within(screen.getByRole('group', { name: 'Task status' })).getAllByRole('button')
  expect(buttons.map(b => b.textContent)).toEqual(['To Do', 'In Progress', 'Quality check', 'Review', 'Completed'])
  fireEvent.click(stage('Quality check'))
  expect(change).toHaveBeenCalledWith('qa')
})

test('only offers the real review or completion action for the current role', () => {
  const pending = { ...task, status: 'in-progress', estimatedHours: 8 }
  const { rerender } = render(<TaskDetailsDialog {...props} task={pending} />)
  expect(stage('Review')).toBeDisabled()
  expect(stage('Completed')).toBeEnabled()
  expect(screen.getByText('1d estimated')).toBeVisible()
  rerender(<TaskDetailsDialog {...props} isHead={false} canComplete={false} task={pending} onDelete={jest.fn()} />)
  expect(stage('Review')).toBeEnabled()
  expect(stage('Completed')).toBeDisabled()
  expect(stage('Request deletion')).toHaveAttribute('aria-haspopup', 'dialog')
  expect(screen.queryByRole('button', { name: 'Delete task' })).toBeNull()
})

test.each([
  [task, false, 'Review'],
  [{ ...task, status: 'completed', completedAt: 'Dec 15' }, true, 'Dec 15'],
  [{ ...task, subtasks: [{ title: 'Draft' }] }, true, 'Managed by milestones'],
])('read-only, finished and milestone-driven tasks retain details without manual transitions', (item, canMove, text) => {
  render(<TaskDetailsDialog {...props} task={item} canMove={canMove}><a href="#file">Attachment</a></TaskDetailsDialog>)
  expect(screen.queryByRole('group', { name: 'Task status' })).toBeNull()
  expect(screen.getByText(text)).toBeVisible()
  expect(screen.getByRole('link')).toBeVisible()
  expect(screen.queryByRole('button', { name: /Delete|Edit|deletion/ })).toBeNull()
})

test('saving locks competing changes and leaves the close control usable', () => {
  const close = jest.fn()
  render(<TaskDetailsDialog {...props} busy onEdit={jest.fn()} onDelete={jest.fn()} onClose={close} />)
  expect(screen.getByRole('status')).toHaveTextContent('Updating')
  for (const name of ['To Do', 'In Progress', 'Completed', 'Edit task', 'Delete task']) expect(stage(name)).toBeDisabled()
  fireEvent.click(stage('Close task details'))
  expect(close).toHaveBeenCalledTimes(1)
})

test('the footer opens a separate confirmation and Escape restores focus without deleting', () => {
  const remove = jest.fn()
  const close = jest.fn()
  function Example() {
    const [confirm, setConfirm] = useState(false)
    return <>
      <TaskDetailsDialog {...props} onDelete={() => setConfirm(true)} onClose={close} />
      {confirm && <TaskDialogSurface aria-label="Confirm" onClose={() => setConfirm(false)}>
        <button onClick={remove}>Confirm delete</button>
      </TaskDialogSurface>}
    </>
  }
  render(<Example />)
  const footerAction = stage('Delete task')
  footerAction.focus()
  fireEvent.click(footerAction)
  const confirmation = screen.getByRole('dialog', { name: 'Confirm' })
  expect(confirmation).toHaveFocus()
  fireEvent.keyDown(confirmation, { key: 'Escape' })
  expect(footerAction).toHaveFocus()
  expect(remove).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  fireEvent.keyDown(footerAction, { key: 'Tab' })
  expect(stage('Close task details')).toHaveFocus()
  fireEvent.keyDown(stage('Close task details'), { key: 'Escape' })
  expect(close).toHaveBeenCalledTimes(1)
})
