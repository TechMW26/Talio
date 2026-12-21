import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { SWRConfig } from 'swr'
import MyTasksPage from '@/app/dashboard/projects/my-tasks/page'

jest.mock('next/navigation', () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }))
jest.mock('@/utils/userHelper', () => ({ getCurrentUser: () => ({ employeeId: 'me' }) }))
jest.mock('@/utils/toast', () => ({ success: jest.fn(), error: jest.fn() }))
jest.mock('@/lib/notificationSounds', () => ({ playNotificationSound: jest.fn(), NotificationSoundTypes: {} }))
jest.mock('@/components/tasks/CreateTaskModal', () => () => null)
jest.mock('@/components/tasks/SubtaskCompletionButton', () => () => null)
jest.mock('@/components/ui/Loader', () => () => null)
jest.mock('@/components/ui/LoadingButton', () => () => null)
jest.mock('@/components/ui/ModalPortal', () => ({ isOpen, children }) => isOpen ? children : null)
jest.mock('@/components/ui/fernly/native', () => ({
  NativeSelect: 'select', Heading1: 'h1', Heading2: 'h2', Heading3: 'h3', NativeButton: 'button', NativeInput: 'input',
}))
jest.mock('@/components/ui/fernly', () => ({
  Card: 'div', CardBody: 'div', SummaryCard: () => null, Skeleton: () => null, Surface: 'div',
  Select: () => null, SelectItem: () => null, Input: 'input',
  Modal: ({ isOpen, children }) => isOpen ? <div role="dialog">{children}</div> : null,
  ModalHeader: 'header', ModalContent: ({ children }) => children(() => {}), ModalBody: 'div', ModalFooter: 'footer',
  Button: ({ onPress, children }) => <button onClick={onPress}>{children}</button>,
}))

const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

test('My Tasks renders one pending card, submits its estimates once, and refreshes it in place', async () => {
  const task = {
    _id: 't', title: 'Write the draft', status: 'todo', project: { _id: 'p', name: 'Launch' },
    assignmentStatus: 'pending', subtasks: [{ _id: 'm', title: 'Copy' }],
  }
  const result = data => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
  global.fetch = jest.fn()
    .mockResolvedValueOnce(result([task]))
    .mockResolvedValueOnce(result(null))
    .mockResolvedValueOnce(result([{ ...task, assignmentStatus: 'accepted' }]))
  render(<SWRConfig value={{ provider: () => new Map() }}><MyTasksPage /></SWRConfig>)
  const card = await screen.findByRole('article')
  expect(screen.getAllByText(task.title)).toHaveLength(1)
  fireEvent.click(within(card).getByRole('button', { name: 'Accept' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getAllByRole('spinbutton')[1], { target: { value: '3' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Accept Task' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(global.fetch).toHaveBeenCalledTimes(3)
  const [[feed], [url, request], [refresh]] = global.fetch.mock.calls
  expect(feed).toMatch(/^\/api\/projects\/my-tasks\?/)
  expect(refresh).toBe(feed)
  expect(url).toBe('/api/projects/p/tasks/t/respond')
  expect(request.method).toBe('POST')
  expect(JSON.parse(request.body)).toEqual({ action: 'accept', milestoneEstimates: [{ id: 'm', estimatedDays: 0, estimatedHours: 3 }] })
  expect(screen.getByRole('article')).toHaveTextContent(task.title)
  expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
})

test('standalone task rejection stays editable on failure and leaves My Tasks after a successful retry', async () => {
  const task = { _id: 'standalone', title: 'Follow up', status: 'todo', assignmentStatus: 'pending' }
  const result = data => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
  global.fetch = jest.fn()
    .mockResolvedValueOnce(result([task]))
    .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ success: false, message: 'Try again' }) })
    .mockResolvedValueOnce(result(null))
    .mockResolvedValueOnce(result([]))
  render(<SWRConfig value={{ provider: () => new Map() }}><MyTasksPage /></SWRConfig>)
  const card = within(await screen.findByRole('article'))
  const filters = screen.getByRole('button', { name: /Filters/ })
  const fields = document.getElementById(filters.getAttribute('aria-controls'))
  expect(fields).not.toBeVisible()
  fireEvent.click(filters)
  expect(filters).toHaveAttribute('aria-expanded', 'true')
  expect(fields).toBeVisible()
  expect(within(fields).getAllByRole('combobox')).toHaveLength(3)
  fireEvent.click(filters)
  expect(fields).not.toBeVisible()
  fireEvent.click(card.getByRole('button', { name: 'Reject' }))
  const reason = card.getByRole('textbox')
  fireEvent.change(reason, { target: { value: 'On leave' } })
  fireEvent.click(card.getByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(card.getByRole('button', { name: 'Confirm' })).toBeEnabled())
  expect(reason).toHaveValue('On leave')
  fireEvent.click(card.getByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
  expect(global.fetch).toHaveBeenCalledTimes(4)
  for (const [url, request] of global.fetch.mock.calls.slice(1, 3)) {
    expect(url).toBe('/api/tasks/standalone/respond')
    expect(JSON.parse(request.body)).toEqual({ action: 'reject', reason: 'On leave' })
  }
})
