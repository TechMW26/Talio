import { render, screen, fireEvent, within, act } from '@testing-library/react'
import KanbanBoard, { canMoveTask } from '@/components/tasks/KanbanBoard'
import { MiraWritingScope } from '@/components/ui/MiraWriting'
import { saveMilestoneMove } from '@/lib/taskApiRoutes'
import fs from 'fs'

const task = { _id: 'one', title: 'Design review', status: 'todo', priority: 'high', project: { _id: 'p1', name: 'Talio' }, assignees: [{ _id: 'a1', assignmentStatus: 'accepted', user: { firstName: 'Alex' } }] }

test('phone status navigation supports swipes, custom tasks and a new search scope', () => {
  const original = window.matchMedia
  window.matchMedia = query => ({ matches: query.includes('767px'), addEventListener() {}, removeEventListener() {} })
  try {
    const tasks = [task, { ...task, _id: 'two', title: 'In progress', status: 'in-progress' }, { ...task, _id: 'three', title: 'QA signoff', status: 'qa' }]
    const board = filterKey => <KanbanBoard filterKey={filterKey} tasks={tasks} showProject onStatusChange={jest.fn()} />
    const { rerender } = render(board('all'))
    const row = screen.getByRole('article')
    expect(row).toHaveTextContent('Design review')
    fireEvent.touchStart(row, { touches: [{ clientX: 240, clientY: 90 }] })
    fireEvent.touchEnd(row, { touches: [], changedTouches: [{ clientX: 100, clientY: 94 }] })
    expect(screen.getByRole('article')).toHaveTextContent('In progress')
    fireEvent.click(screen.getByRole('button', { name: /Other 1/ }))
    expect(screen.getByRole('article')).toHaveTextContent('QA signoff')
    expect(screen.queryByRole('button', { name: 'Move QA signoff' })).toBeNull()
    rerender(board('search'))
    expect(screen.getByRole('article')).toHaveTextContent('Design review')
  } finally {
    window.matchMedia = original
  }
})

test('dynamic columns preserve order, colors and custom move actions beyond four columns', () => {
  const columns = ['todo', 'in-progress', 'review', 'completed', 'qa', 'ready'].map(key => ({ key, label: key, color: 'pink' }))
  const move = jest.fn()
  render(<KanbanBoard tasks={[task, { ...task, _id: 'qa-task', title: 'Check quality', status: 'qa' }]} statusColumns={columns} onStatusChange={move} />)
  expect(screen.getAllByRole('region').map(el => el.dataset.kanbanColumn)).toEqual(columns.map(s => s.key))
  expect(within(screen.getByRole('region', { name: 'qa' })).getByText('Check quality')).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'qa' }).querySelector('header > span')).toHaveStyle({ background: '#f472b6' })
  fireEvent.click(screen.getByRole('button', { name: 'Move Design review' }))
  fireEvent.click(screen.getByRole('button', { name: 'ready', exact: true }))
  expect(move).toHaveBeenCalledWith(task, 'ready')
})
test('desktop keeps horizontal columns and phones give the selected lane full width', () => {
  const css = fs.readFileSync('components/tasks/KanbanBoard.module.css', 'utf8')
  expect(css).toContain('grid-auto-flow: column')
  expect(css).toContain('grid-auto-columns: minmax(250px, 1fr)')
  expect(css).toContain('grid-auto-columns: 100%')
  expect(css).toContain('.column[hidden] { display: none; }')
  expect(css).not.toContain('repeat(4,')
})

test('shared board keeps details and project actions separate', () => {
  const open = jest.fn(), project = jest.fn()
  render(<KanbanBoard tasks={[task]} onTaskClick={open} onProjectClick={project} showProject />)
  fireEvent.click(screen.getByRole('button', { name: 'Talio' }))
  expect(project).toHaveBeenCalledWith('p1')
  expect(open).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole('article', { name: 'Design review, To Do' }), { key: 'Enter' })
  expect(open).toHaveBeenCalledWith(task)
})
test('native drop calls the existing status handler without locally changing data', () => {
  const move = jest.fn(), dataTransfer = { setData: jest.fn() }
  render(<KanbanBoard tasks={[task]} onStatusChange={move} />)
  fireEvent.dragStart(screen.getByRole('article'), { dataTransfer })
  const column = screen.getByRole('region', { name: 'In Progress' })
  fireEvent.dragOver(column, { dataTransfer })
  fireEvent.drop(column, { dataTransfer })
  expect(move).toHaveBeenCalledWith(task, 'in-progress')
  expect(within(screen.getByRole('region', { name: 'To Do' })).getByText('Design review')).toBeInTheDocument()
})
test('Fernly move menu provides touch/keyboard equivalent with the same callback', () => {
  const move = jest.fn(), open = jest.fn()
  render(<KanbanBoard tasks={[task]} onStatusChange={move} onTaskClick={open} />)
  fireEvent.click(screen.getByRole('button', { name: 'Move Design review' }))
  fireEvent.click(screen.getByRole('button', { name: 'Review', exact: true }))
  expect(move).toHaveBeenCalledWith(task, 'review')
  expect(open).not.toHaveBeenCalled()
})
test('milestones allow moves while pending and read-only cards retain restrictions', () => {
  const pending = { ...task, assignmentStatus: 'pending', assignees: [] }
  expect(canMoveTask(pending, true)).toBe(false)
  expect(canMoveTask({ ...task, subtasks: [{ completed: false }] }, true)).toBe(true)
  expect(canMoveTask(task, false)).toBe(false)
  render(<KanbanBoard tasks={[pending]} onStatusChange={jest.fn()} />)
  expect(screen.getByRole('article')).toHaveAttribute('draggable', 'false')
  expect(screen.queryByRole('button', { name: 'Move Design review' })).not.toBeInTheDocument()
  expect(screen.getByText('Pending acceptance')).toBeInTheDocument()
})
test('review approval tasks are visible, empty columns remain drop targets', () => {
  render(<KanbanBoard tasks={[{ ...task, status: 'completed-pending-approval' }]} />)
  expect(within(screen.getByRole('region', { name: 'Review' })).getByText('Design review')).toBeInTheDocument()
  expect(screen.getAllByText('No tasks here yet')).toHaveLength(3)
})

const tracked = { ...task, subtasks: [
  { _id: 'outline', title: 'Outline', completed: true },
  { _id: 'draft', title: 'Draft' },
  { _id: 'proof', title: 'Proof' }
] }
function dropTracked(move, destination = 'In Progress', scope = null) {
  render(<MiraWritingScope.Provider value={scope}><KanbanBoard tasks={[tracked]} onStatusChange={move} /></MiraWritingScope.Provider>)
  const dataTransfer = { setData: jest.fn() }
  fireEvent.dragStart(screen.getByRole('article'), { dataTransfer })
  fireEvent.drop(screen.getByRole('region', { name: destination }), { dataTransfer })
  return within(screen.getByRole('dialog'))
}
test('dropping stages a checklist, saves only newly checked IDs, and preserves existing work', async () => {
  const move = jest.fn()
  const dialog = dropTracked(move)
  expect(move).not.toHaveBeenCalled()
  expect(dialog.getByLabelText(/Outline/)).toBeDisabled()
  expect(dialog.getByText('Save and move')).toBeDisabled()
  fireEvent.click(dialog.getByLabelText('Draft'))
  await act(async () => fireEvent.click(dialog.getByText('Save and move')))
  expect(move).toHaveBeenCalledWith(tracked, 'in-progress', expect.objectContaining({ completedIds: ['draft'], fromStatus: 'todo', skipReason: '' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
test('skip requires a nonblank reason and never commits a tentative check', async () => {
  const move = jest.fn()
  const dialog = dropTracked(move)
  fireEvent.click(dialog.getByLabelText('Proof'))
  fireEvent.click(dialog.getByText('Skip for now'))
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: '  ' } })
  expect(dialog.getByText('Skip and move')).toBeDisabled()
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: '  Work started  ' } })
  await act(async () => fireEvent.click(dialog.getByText('Skip and move')))
  expect(move).toHaveBeenCalledWith(tracked, 'in-progress', expect.objectContaining({ completedIds: [], skipReason: 'Work started' }))
})
test('opening and cancelling a Mira draft never submits the milestone form', () => {
  const move = jest.fn()
  const modal = HTMLDialogElement.prototype
  const originalShow = modal.showModal, originalClose = modal.close
  modal.showModal = function () { this.open = true }
  modal.close = function () { this.open = false }
  try {
    const dialog = dropTracked(move, 'In Progress', 'talio')
    fireEvent.click(dialog.getByText('Skip for now'))
    const reason = dialog.getByLabelText('Reason for skipping')
    fireEvent.change(reason, { target: { value: 'Started today' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Write with Mira: Reason for skipping' }))
    const draft = dialog.getByRole('dialog', { name: 'Write with Mira' })
    fireEvent.click(within(draft).getByRole('button', { name: 'Cancel' }))
    expect(reason).toHaveValue('Started today')
    expect(move).not.toHaveBeenCalled()
  } finally {
    modal.showModal = originalShow
    modal.close = originalClose
  }
})
test('completion requires all remaining milestones and a failed save stays open', async () => {
  const move = jest.fn().mockRejectedValue(new Error('Refresh the board'))
  const dialog = dropTracked(move, 'Completed')
  expect(dialog.queryByText('Skip for now')).toBeNull()
  fireEvent.click(dialog.getByLabelText('Draft'))
  expect(dialog.getByText('Save and move')).toBeDisabled()
  fireEvent.click(dialog.getByLabelText('Proof'))
  await act(async () => fireEvent.click(dialog.getByText('Save and move')))
  expect(dialog.getByRole('alert')).toHaveTextContent('Refresh the board')
  expect(dialog.getByLabelText('Draft')).toBeChecked()
  expect(move).toHaveBeenCalledTimes(1)
})
test('a menu move can be canceled without updating the task', () => {
  const move = jest.fn()
  render(<KanbanBoard tasks={[tracked]} onStatusChange={move} />)
  fireEvent.click(screen.getByRole('button', { name: 'Move Design review' }))
  fireEvent.click(screen.getByRole('button', { name: 'In Progress' }))
  fireEvent.click(screen.getByText('Cancel'))
  expect(move).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})
test.each([[tracked, '/api/projects/p1/tasks/one'], [{ ...tracked, project: null }, '/api/tasks/one']])('one PUT saves the board selection and uses the returned status: %s', async (row, url) => {
  const original = global.fetch
  const request = { fromStatus: 'todo', completedIds: ['draft', 'proof'], skipReason: '' }
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ success: true, data: { status: 'review', subtasks: row.subtasks } }) }))
  try {
    const { message, saved } = await saveMilestoneMove(row, 'completed', request)
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(global.fetch).toHaveBeenCalledWith(url, expect.objectContaining({ method: 'PUT', body: JSON.stringify({ status: 'completed', milestoneMove: request }) }))
    expect(saved.status).toBe('review')
    expect(message).toMatch(/approval/)
  } finally {
    global.fetch = original
  }
})

test('pointer drag makes a card-sized slot, settles, then uses the existing status handler', () => {
  jest.useFakeTimers()
  const move = jest.fn()
  render(<KanbanBoard tasks={[task, { ...task, _id: 'two', title: 'Next task', status: 'in-progress' }]} onStatusChange={move} />)
  const card = screen.getByRole('article', { name: 'Design review, To Do' })
  card.getBoundingClientRect = () => ({ left: 0, top: 0, width: 250, height: 160 })
  const column = screen.getByRole('region', { name: 'In Progress' })
  const next = within(column).getByRole('article')
  next.getBoundingClientRect = () => ({ top: 200, height: 160 })
  const original = document.elementFromPoint
  document.elementFromPoint = jest.fn(() => next)
  fireEvent(card, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 20, clientY: 20 }))
  fireEvent(window, new MouseEvent('pointermove', { clientX: 300, clientY: 100 }))
  expect(within(column).getByRole('status', { name: 'Drop task here' })).toHaveStyle({ height: '160px' })
  expect(document.querySelector('[data-drop-slot]').nextElementSibling).toContainElement(next)
  expect(move).not.toHaveBeenCalled()
  fireEvent(window, new MouseEvent('pointerup'))
  act(() => jest.advanceTimersByTime(350))
  expect(move).toHaveBeenCalledWith(task, 'in-progress')
  expect(document.querySelector('[data-drop-slot]')).toBeNull()
  document.elementFromPoint = original
  jest.useRealTimers()
})

test('cancelled pointer drags remove projection without mutating status', () => {
  const move = jest.fn()
  const { unmount } = render(<KanbanBoard tasks={[task]} onStatusChange={move} />)
  const original = document.elementFromPoint
  document.elementFromPoint = jest.fn(() => screen.getByRole('region', { name: 'Review' }))
  fireEvent(screen.getByRole('article'), new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
  fireEvent(window, new MouseEvent('pointermove', { clientX: 100, clientY: 100 }))
  expect(screen.getByRole('status')).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(move).not.toHaveBeenCalled()
  unmount()
  document.elementFromPoint = original
})
