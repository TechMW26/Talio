import { render, screen, fireEvent } from '@testing-library/react'
import AssetsPage from '@/app/dashboard/assets/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'

jest.mock('@/hooks/useAuthedSWR', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/hooks/usePermission', () => ({ __esModule: true, default: () => ({ can: () => true }) }))
jest.mock('@/hooks/useApiMutation', () => ({ __esModule: true, default: () => ({ mutate: jest.fn(), isLoading: false }) }))
jest.mock('@/hooks/useEmployeeDirectorySearch', () => ({ __esModule: true, default: () => ({ employees: [], isLoading: false }) }))
jest.mock('@/contexts/SocketContext', () => ({ useSocket: () => ({ socket: null, isConnected: false, subscribe: jest.fn() }), REALTIME_EVENTS: {} }))
jest.mock('@/contexts/CompanyTimezoneContext', () => ({ useCompanyTimezone: () => 'Asia/Kolkata' }))

test('asset list can be filtered by employee name or code', () => {
  localStorage.setItem('user', JSON.stringify({ _id: 'u1', employeeId: 'e9' }))
  const assets = [
    { _id: '1', name: 'Dell Laptop', assetCode: 'LAP-1', category: 'laptop', status: 'assigned', assignedTo: { _id: 'e1', firstName: 'Mariyam', lastName: 'Khan', employeeCode: 'D121' } },
    { _id: '2', name: 'HP Laptop', assetCode: 'LAP-2', category: 'laptop', status: 'assigned', assignedTo: { _id: 'e2', firstName: 'Deepa', lastName: 'Mishra', employeeCode: 'D31' } },
  ]
  useAuthedSWR.mockImplementation(key => key === '/api/assets' ? { data: { data: assets }, mutate: jest.fn() } : { data: undefined, mutate: jest.fn() })
  render(<AssetsPage />)
  const filter = screen.getByRole('searchbox', { name: 'Filter assets by employee' })
  expect(screen.getByText('Dell Laptop')).toBeTruthy()
  expect(screen.getByText('HP Laptop')).toBeTruthy()
  fireEvent.change(filter, { target: { value: 'deepa' } })
  expect(screen.queryByText('Dell Laptop')).toBeNull()
  expect(screen.getByText('HP Laptop')).toBeTruthy()
  fireEvent.change(filter, { target: { value: 'd121' } })
  expect(screen.getByText('Dell Laptop')).toBeTruthy()
  expect(screen.queryByText('HP Laptop')).toBeNull()
  fireEvent.change(filter, { target: { value: 'nobody' } })
  expect(screen.getByText('No assets match "nobody"')).toBeTruthy()
})
