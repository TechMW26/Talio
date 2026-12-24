import { render, screen, fireEvent } from '@testing-library/react'
import LiveUsersPage from '@/app/dashboard/admin/live-users/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'

jest.mock('@/hooks/useAuthedSWR', () => jest.fn())
jest.mock('@/hooks/useApiMutation', () => () => ({}))
jest.mock('@/contexts/SocketContext', () => ({ useSocket: () => ({}) }))
jest.mock('@/components/profile/ProfileAvatar', () => () => null)
jest.mock('@/components/mobile/CompactSection', () => ({ children }) => children)
jest.mock('@/components/mobile/SectionPicker', () => ({ options, onChange }) =>
  options.map(tab => <button key={tab.id} onClick={() => onChange(tab.id)}>{tab.label}</button>))
jest.mock('@/components/ui/fernly', () => ({
  SummaryCard: () => null, Button: () => null, Surface: 'div',
}))
jest.mock('@/components/ui/fernly/native', () => ({
  NativeButton: 'button', NativeSelect: 'select', NativeInput: 'input', Heading1: 'h1', Heading3: 'h3',
}))
jest.mock('@/components/ui/BackgroundRefreshIndicator', () => () => null)
jest.mock('@/utils/toast', () => ({}))

test('online device counts, filters and department badges update when a snapshot replaces the previous list', () => {
  const timestamp = '2026-12-24T11:30:00Z'
  const mobile = { type: 'mobile', label: 'Android app', lastSeen: timestamp }
  const desktop = { type: 'desktop', label: 'Windows desktop', lastSeen: timestamp }
  const all = [
    { userId: 'u', employeeId: 'a', id: 'u', fullName: 'Sam', devices: [mobile, desktop] },
    { userId: 'v', employeeId: 'b', id: 'v', fullName: 'Robin', devices: [] },
  ]
  const directory = { timestamp, data: { users: { all }, byDepartment: [{ id: 'd', name: 'Design', users: all }] } }
  let snapshot
  useAuthedSWR.mockImplementation(key => ({ data: key?.includes('?devices') ? snapshot : directory }))
  const { rerender } = render(<LiveUsersPage />)
  expect(screen.getByText(/2 devices online/)).toBeTruthy()
  expect(screen.queryByText('Robin')).toBeNull()
  const filter = screen.getByLabelText('Filter by device')
  fireEvent.change(filter, { target: { value: 'offline' } })
  expect(screen.getByText('Robin')).toBeTruthy()
  expect(screen.queryByText('Sam')).toBeNull()
  fireEvent.change(filter, { target: { value: 'desktop' } })
  fireEvent.click(screen.getByText('By Department'))
  fireEvent.click(screen.getByText('Design'))
  expect(screen.getByText('Windows desktop')).toBeTruthy()
  snapshot = { timestamp: '2026-12-24T11:31:00Z', data: { online: [{ ...all[0], devices: [mobile] }] } }
  rerender(<LiveUsersPage />)
  expect(screen.queryByText('Sam')).toBeNull()
  fireEvent.change(filter, { target: { value: 'mobile' } })
  expect(screen.getByText('Android app')).toBeTruthy()
  expect(screen.queryByText('Windows desktop')).toBeNull()
  expect(screen.getByText(/1 device online/)).toBeTruthy()
})
