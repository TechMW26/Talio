import { act, render, screen, fireEvent, within } from '@testing-library/react'
import ProfilePage from '@/app/dashboard/profile/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'

jest.mock('@/hooks/useAuthedSWR', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }))
jest.mock('next/dynamic', () => () => function MockLanyard({ employee }) {
  return <div>Interactive employee ID <span>{employee.status === 'active' ? 'Active Employee' : employee.status}</span></div>
})
jest.mock('@/utils/userHelper', () => ({ syncUserData: jest.fn(), broadcastUserUpdate: jest.fn() }))
jest.mock('@/components/AadhaarVerificationSection', () => function MockVerification() { return <div>Identity verification</div> })
jest.mock('@/components/ActiveSessionsSection', () => function MockSessions() { return <div>Active sessions</div> })
jest.mock('@/components/TiltWrapper', () => ({ children }) => children)
jest.mock('@/components/ui/fernly', () => ({
  Modal: function MockModal({ isOpen }) { return isOpen ? <div>Photo guidance</div> : null }, ModalContent: () => null, ModalHeader: () => null,
  ModalBody: () => null, ModalFooter: () => null, Button: () => null, Skeleton: () => null,
}))

const profile = { success: true, data: {
  user: { _id: 'user-test' },
  employee: { _id: 'employee-test', firstName: 'Test', lastName: 'Person',
    email: 'test@example.com', status: 'active', phone: '1234567890',
    department: { name: 'Engineering' }, designation: { title: 'Engineer' } },
} }
beforeEach(() => {
  useAuthedSWR.mockImplementation((url) => ({ isLoading: false, mutate: jest.fn(),
    data: url === '/api/profile' ? profile : url.endsWith('/kri')
      ? { data: { responsibilities: [{ title: 'Build features', description: 'Deliver quality work' }] } }
      : { data: { isComplete: true } },
  }))
})
test('renders own identity, details and protected workflows together', () => {
  render(<ProfilePage />)
  expect(screen.getByRole('heading', { name: 'My profile' })).toBeTruthy()
  expect(screen.getByRole('complementary', { name: 'Your digital employee ID' })).toBeTruthy()
  expect(screen.getByRole('complementary', { name: 'Your digital employee ID' }).contains(screen.getByText('Active Employee'))).toBe(true)
  expect(screen.getByText('test@example.com')).toBeTruthy()
  expect(screen.getByText('Identity verification')).toBeTruthy()
  expect(screen.getByText('Active sessions')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Resignations & exits' }).getAttribute('href')).toBe('/dashboard/resignations?view=mine')
  expect(screen.queryByRole('button', { name: 'Update profile photo' })).toBeNull()
})
test('responsibilities remain visible alongside profile details and edit/cancel', () => {
  render(<ProfilePage />)
  expect(screen.queryByRole('button', { name: 'Key Responsibilities' })).toBeNull()
  expect(screen.getByRole('complementary', { name: 'Key responsibilities' })).toBeTruthy()
  expect(screen.getByText('Build features')).toBeTruthy()
  expect(screen.getByText('Personal Information')).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit Profile' })[0])
  expect(screen.getAllByPlaceholderText('Enter phone number')[0].value).toBe('1234567890')
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancel', exact: true })[0])
  expect(screen.queryByPlaceholderText('Enter phone number')).toBeNull()
})

describe('touch profile', () => {
  const original = window.matchMedia
  const changes = new Set()
  let width, touch
  beforeEach(() => {
    width = 390
    touch = true
    window.matchMedia = query => ({
      get matches() { return query.includes('pointer') ? touch : width <= Number(query.match(/(\d+)px/)?.[1]) },
      addEventListener: (_, fn) => changes.add(fn),
      removeEventListener: (_, fn) => changes.delete(fn),
      addListener: fn => changes.add(fn),
      removeListener: fn => changes.delete(fn),
    })
  })
  afterEach(() => { window.matchMedia = original })

  test.each([320, 768, 820, 1024, 1180])('ID and all sections are reachable at %ipx', size => {
    width = size
    render(<ProfilePage />)
    const badge = within(screen.getByRole('complementary', { name: 'Your digital employee ID' }))
    expect(screen.queryByText(/Interactive employee ID/)).toBeNull()
    expect(badge.getByText('Test Person')).toBeVisible()
    fireEvent.click(badge.getByRole('button', { name: 'Flip ID' }))
    expect(badge.getByText('test@example.com')).toBeVisible()
    expect(badge.getByText('1234567890')).toBeVisible()
    fireEvent.click(badge.getByRole('button', { name: 'Show front' }))
    expect(screen.getByText('Personal Information')).toBeVisible()
    expect(screen.getByText('Emergency Contact')).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Work' }))
    expect(screen.getByText('Personal Information')).not.toBeVisible()
    expect(screen.getByText('Build features')).toBeVisible()
    expect(screen.getByText('Employment Information')).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
    expect(screen.getByText('Build features')).not.toBeVisible()
    expect(screen.getByText('Identity verification')).toBeVisible()
    expect(screen.getByText('Active sessions')).toBeVisible()
    expect(screen.getByRole('link', { name: /Resignations/ })).toHaveAttribute('href', '/dashboard/resignations?view=mine')
    fireEvent.click(badge.getByRole('button', { name: 'Update profile photo' }))
    expect(screen.getByText('Photo guidance')).toBeVisible()
  })

  test('rotating while editing preserves the draft and desktop restores the lanyard', () => {
    render(<ProfilePage />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    const phone = () => screen.getAllByPlaceholderText('Enter phone number')[0]
    fireEvent.change(phone(), { target: { value: '7654321000' } })
    width = 820
    act(() => changes.forEach(fn => fn()))
    expect(phone()).toHaveValue('7654321000')
    expect(screen.queryByRole('tablist')).toBeNull()
    width = 1366
    touch = false
    act(() => changes.forEach(fn => fn()))
    expect(screen.getByText(/Interactive employee ID/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Flip ID' })).toBeNull()
    expect(phone()).toHaveValue('7654321000')
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0])
    expect(screen.getByText('1234567890')).toBeVisible()
  })
})
