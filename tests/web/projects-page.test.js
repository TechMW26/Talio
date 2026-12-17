import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ProjectsPage from '@/app/dashboard/projects/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'

jest.mock('@/hooks/useAuthedSWR', () => jest.fn())
jest.mock('@/hooks/useApiMutation', () => jest.fn())
jest.mock('@/utils/toast', () => ({ success: jest.fn(), error: jest.fn() }))
jest.mock('@/lib/notificationSounds', () => ({ playNotificationSound: jest.fn(), NotificationSoundTypes: {} }))
jest.mock('@/components/ui/AsciiLoading', () => ({ Skeleton: () => null }))
jest.mock('@/components/ui/MiraWriting', () => ({ withMiraWriting: component => component }))
jest.mock('@/components/ui/HeroModal', () => () => null)

const launch = {
  _id: 'launch', name: 'Launch', description: 'Design handoff', status: 'ongoing',
  priority: 'high', endDate: '2020-01-01', completionPercentage: 40,
  taskStats: { total: 5, completed: 2, inProgress: 1 },
  projectHeads: [{ firstName: 'Sam' }, { firstName: 'Alex' }],
}
const active = [
  launch,
  { ...launch, _id: 'review', name: 'Review', description: '', completionPercentage: 100 },
  { _id: 'other', name: 'Research', status: 'planned' },
]
const execute = jest.fn()
const originalMatchMedia = window.matchMedia
const originalResizeObserver = window.ResizeObserver

beforeEach(() => {
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  useAuthedSWR.mockImplementation(key => ({ data: { data: key.endsWith('active') ? active : [] } }))
  useApiMutation.mockReturnValue({ execute })
})
afterEach(() => {
  window.ResizeObserver = originalResizeObserver
  window.matchMedia = originalMatchMedia
  jest.clearAllMocks()
})

test('rows open the project and show progress, additional leads and missing values', () => {
  render(<ProjectsPage />)
  expect(screen.getByText('Create project').closest('a')).toHaveAttribute('href', '/dashboard/projects/create')
  const row = screen.getByRole('link', { name: 'Launch' })
  expect(row).toHaveAttribute('href', '/dashboard/projects/launch')
  expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
  expect(row).toHaveTextContent('2/5 tasks done · 1 in progress')
  expect(row).toHaveTextContent('Sam+1')
  const results = within(screen.getByRole('list', { name: 'Projects' }))
  expect(results.getByText('Awaiting review')).toBeVisible()
  expect(results.getByText('No due date')).toBeVisible()
  expect(results.getByText('Unassigned')).toBeVisible()
})

test('overdue excludes review and undated work, combines with search, and resets on tab change', async () => {
  render(<ProjectsPage />)
  fireEvent.click(screen.getByRole('button', { name: /Overdue 1/ }))
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  const search = screen.getByRole('searchbox', { name: 'Search projects' })
  fireEvent.change(search, { target: { value: '  HANDOFF  ' } })
  expect(screen.getByRole('link', { name: 'Launch' })).toBeVisible()
  fireEvent.change(search, { target: { value: 'nothing' } })
  await act(async () => fireEvent.click(screen.getByText('Clear search')))
  expect(search).toHaveValue('')
  fireEvent.click(screen.getByRole('tab', { name: 'Completed' }))
  expect(useAuthedSWR).toHaveBeenLastCalledWith('/api/projects?status=completed', expect.objectContaining({ keepPreviousData: false }))
  expect(screen.getByText('No completed projects')).toBeVisible()
  fireEvent.click(screen.getByText('Show active projects'))
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  fireEvent.click(screen.getByRole('tab', { name: 'Archived' }))
  expect(screen.getByText('No archived projects')).toBeVisible()
})

test('priorities stay in urgency order, including levels without matches, and can be cleared', () => {
  render(<ProjectsPage />)
  const priority = screen.getByRole('combobox', { name: 'Filter by priority' })
  expect(Array.from(priority.options, option => option.text)).toEqual(['All priorities', 'Critical', 'High', 'Medium', 'Low'])
  fireEvent.change(priority, { target: { value: 'critical' } })
  expect(screen.getByText('No matching projects')).toBeVisible()
  fireEvent.change(priority, { target: { value: 'high' } })
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.change(priority, { target: { value: '' } })
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})

test('project filters combine, use the displayed status and match secondary and missing leads', () => {
  render(<ProjectsPage />)
  const select = (name, value) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } })
  select('Filter by lead', 'Alex')
  select('Filter by priority', 'high')
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  select('Filter by status', 'completed_pending_approval')
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByRole('link', { name: 'Review' })).toBeVisible()
  select('Filter by due date', 'undated')
  expect(screen.getByText('No matching projects')).toBeVisible()
  fireEvent.click(screen.getByText('Clear all filters'))
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  select('Filter by lead', 'unassigned')
  select('Filter by due date', 'undated')
  expect(screen.getByRole('link', { name: 'Research' })).toBeVisible()
  fireEvent.click(screen.getByText('Reset filters (2)'))
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})

test('due filters use calendar days and reset when switching project lists', () => {
  const date = offset => {
    const today = new Date()
    today.setDate(today.getDate() + offset)
    return today.toISOString()
  }
  useAuthedSWR.mockReturnValue({ data: { data: [0, 6, 7].map(offset => ({
    ...launch, _id: String(offset), name: 'Day ' + offset, endDate: date(offset),
  })) } })
  render(<ProjectsPage />)
  const due = screen.getByRole('combobox', { name: 'Filter by due date' })
  fireEvent.change(due, { target: { value: 'today' } })
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  fireEvent.change(due, { target: { value: 'week' } })
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(screen.getByRole('tab', { name: 'Completed' }))
  expect(due).toHaveValue('')
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})

test.each([['Accept', 'accept'], ['Decline', 'reject']])('%s stays separate from project navigation', async (label, action) => {
  useAuthedSWR.mockReturnValue({ data: { data: [{ ...launch, userInvitationStatus: 'invited' }] } })
  execute.mockResolvedValueOnce({ success: true })
  render(<ProjectsPage />)
  const button = screen.getByRole('button', { name: label })
  expect(button.closest('a')).toBeNull()
  fireEvent.click(button)
  expect(execute).toHaveBeenCalledWith('/api/projects/launch/respond', { action })
  await waitFor(() => expect(button).toBeEnabled())
})

test('pending and failed requests are not shown as an empty project list', async () => {
  const mutate = jest.fn()
  useAuthedSWR.mockReturnValue({ isLoading: true })
  const view = render(<ProjectsPage />)
  expect(screen.getByRole('status', { name: 'Loading projects' })).toBeVisible()
  useAuthedSWR.mockReturnValue({ error: new Error('Offline'), mutate })
  view.rerender(<ProjectsPage />)
  expect(screen.queryByText('No active projects')).toBeNull()
  await act(async () => fireEvent.click(screen.getByText('Retry')))
  expect(mutate).toHaveBeenCalledTimes(1)
  useAuthedSWR.mockReturnValue({ data: { data: {} }, mutate })
  view.rerender(<ProjectsPage />)
  expect(screen.getByText('Retry')).toBeEnabled()
})
