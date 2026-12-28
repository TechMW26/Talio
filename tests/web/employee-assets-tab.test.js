import { render, screen, fireEvent } from '@testing-library/react'
import EmployeeDetailPage from '@/app/dashboard/employees/[id]/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'

jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'e1' }), useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }))
jest.mock('@/hooks/useAuthedSWR', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/components/employees/EmployeeLifecyclePanel', () => () => null)
jest.mock('@/components/performance/PerformanceAppraisalPanel', () => () => null)
jest.mock('@/components/remoteSupport/RemoteSupportAdminPanel', () => () => null)

test('employee profile Assets tab shows the assigned asset details', () => {
  const employee = { _id: 'e1', firstName: 'Asha', lastName: 'Rao', employeeCode: 'D1', status: 'active' }
  const assets = [{ _id: 'a1', assignedTo: { _id: 'e1' }, name: 'Dell Laptop', assetCode: 'LAP-7', serialNumber: 'SN123', status: 'assigned' }]
  useAuthedSWR.mockImplementation(key => {
    if (key === '/api/employees/e1') return { data: { data: employee }, mutate: jest.fn() }
    if (key === '/api/assets?employeeId=e1') return { data: { data: assets }, mutate: jest.fn() }
    return { data: undefined, mutate: jest.fn() }
  })
  render(<EmployeeDetailPage />)
  expect(screen.queryByText('Dell Laptop')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Assets' }))
  expect(screen.getByRole('button', { name: 'Assets' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('Dell Laptop')).toBeTruthy()
  expect(screen.getByText('LAP-7')).toBeTruthy()
  expect(screen.getByText('SN123')).toBeTruthy()
})
