import { act, fireEvent, render, screen } from '@testing-library/react'
import MeetingsPage from '@/app/dashboard/meetings/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'

jest.mock('@/hooks/useAuthedSWR', () => jest.fn())
jest.mock('@/hooks/useApiMutation', () => () => ({}))
jest.mock('@/contexts/SocketContext', () => ({ useSocket: () => ({}) }))
jest.mock('@/contexts/MeetingSessionContext', () => ({ useMeetingSession: () => null }))
jest.mock('@/utils/toast', () => ({}))
jest.mock('@/components/ui/ErrorBoundary', () => ({ DataErrorState: () => null }))
jest.mock('@/components/ui/AsciiLoading', () => ({ Skeleton: () => null }))
jest.mock('@/components/ui/HeroModal', () => () => null)
jest.mock('@/app/dashboard/meetings/components/CreateMeetingModal', () => () => null)
jest.mock('@/app/dashboard/meetings/components/EditMeetingModal', () => () => null)

const matchMedia = window.matchMedia
const resizeObserver = window.ResizeObserver
const refresh = jest.fn()
const params = () => new URL(useAuthedSWR.mock.lastCall[0], 'http://localhost').searchParams

beforeEach(() => {
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
})
afterEach(() => {
  window.matchMedia = matchMedia
  window.ResizeObserver = resizeObserver
  jest.useRealTimers()
  jest.clearAllMocks()
})

test('one card per invite; Past hides obsolete actions and tab changes reset pagination', () => {
  const meeting = {
    _id: 'next', title: 'Planning', status: 'scheduled', type: 'online', myInviteStatus: 'pending',
    organizer: { firstName: 'Test', lastName: 'Host' }, scheduledStart: '2099-01-01T09:00Z', scheduledEnd: '2099-01-01T10:00Z',
  }
  // Include stale rows to check the last guard after a room changes state.
  useAuthedSWR.mockReturnValue({ data: { pagination: { pages: 2 }, data: [
    meeting, { ...meeting, _id: 'done', title: 'Finished', status: 'completed' },
    { ...meeting, _id: 'old', title: 'Old', scheduledStart: '2020-01-01T09:00Z', scheduledEnd: '2020-01-01T10:00Z', isOrganizer: true },
  ] }, mutate: refresh })
  render(<MeetingsPage />)
  expect(params().get('period')).toBe('upcoming')
  expect(screen.getByText('Planning')).toBeVisible()
  expect(screen.getByText('Accept')).toBeVisible()
  expect(screen.queryByText('Finished')).toBeNull()
  expect(screen.queryByText('Old')).toBeNull()
  fireEvent.click(screen.getByLabelText('Next page'))
  expect(params().get('page')).toBe('2')
  fireEvent.click(screen.getByRole('tab', { name: 'Past' }))
  expect(params().get('period')).toBe('past')
  expect(params().get('page')).toBe('1')
  expect(screen.queryByText('Planning')).toBeNull()
  expect(screen.getByText('Finished')).toBeVisible()
  expect(screen.getByText('expired')).toBeVisible()
  expect(screen.queryByText('Accept')).toBeNull()
  expect(screen.queryByLabelText('Edit Old')).toBeNull()
  expect(screen.queryByText(/Join/)).toBeNull()
  expect(screen.getAllByText('View Details')).toHaveLength(2)
})

test('search combines with filters and an empty Now view revalidates at the next start', () => {
  jest.useFakeTimers()
  useAuthedSWR.mockReturnValue({ data: { pagination: { pages: 0, nextChangeAt: Date.now() + 1000 }, data: [] }, mutate: refresh })
  render(<MeetingsPage />)
  fireEvent.click(screen.getByRole('tab', { name: 'Now' }))
  expect(screen.getByText('No meetings in progress')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Meeting type'), { target: { value: 'online' } })
  fireEvent.change(screen.getByLabelText('Search meetings'), { target: { value: 'Test Host' } })
  act(() => jest.advanceTimersByTime(350))
  expect(Object.fromEntries(params())).toMatchObject({ period: 'now', search: 'Test Host', type: 'online' })
  expect(refresh).not.toHaveBeenCalled()
  act(() => jest.advanceTimersByTime(800))
  expect(refresh).toHaveBeenCalledTimes(1)
})
