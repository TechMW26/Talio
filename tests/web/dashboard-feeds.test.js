import { render, screen, fireEvent } from '@testing-library/react'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import BirthdayWidget from '@/components/widgets/BirthdayWidget'
import RecentActivitiesWidget from '@/components/widgets/RecentActivitiesWidget'

jest.mock('@/hooks/useAuthedSWR', () => jest.fn())
jest.mock('@/lib/timezone', () => ({
  getTimezone: () => 'Asia/Kolkata', getTodayDateString: () => '2026-12-31',
}))

test('birthdays cross New Year without showing birth years or duplicate birthdays', () => {
  useAuthedSWR.mockReturnValue({ data: { data: [
    { _id: 'a', firstName: 'Sam', dateOfBirth: '1991-01-01' },
    { _id: 'b', firstName: 'Lee', dateOfBirth: '1994-12-31' },
    { _id: 'c', firstName: 'Alex', dateOfBirth: '1991-01-02' },
  ] } })
  const view = render(<BirthdayWidget limit={2} />)
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(/Lee.*Today/)
  expect(screen.getAllByRole('listitem')[1]).toHaveTextContent(/Sam.*Jan/)
  view.rerender(<BirthdayWidget limit={10} />)
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  expect(view.container.textContent).not.toMatch(/1991|1994/)
})

test('activity never requests a team feed or renders another employee’s punches', () => {
  useAuthedSWR.mockReturnValue({ data: { data: [
    { _id: 'a', employee: { _id: 'me' }, checkIn: '2026-12-21T08:00Z', checkOut: '2026-12-21T16:00Z' },
    { _id: 'b', employee: { _id: 'other' }, checkIn: '2026-12-22T08:00Z' },
    { _id: 'c', employee: { _id: 'me' }, checkIn: 'invalid' },
  ] } })
  const view = render(<RecentActivitiesWidget />)
  expect(useAuthedSWR).toHaveBeenLastCalledWith(null, { keepPreviousData: false })
  view.rerender(<RecentActivitiesWidget employeeId="me" limit={1} />)
  expect(useAuthedSWR).toHaveBeenLastCalledWith('/api/attendance?employeeId=me', { keepPreviousData: false })
  expect(screen.getByRole('listitem')).toHaveTextContent('Checked out')
  view.rerender(<RecentActivitiesWidget employeeId="me" limit={8} />)
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})

test('loading and retry states never report an empty list', () => {
  const mutate = jest.fn()
  useAuthedSWR.mockReturnValue({ isLoading: true })
  const view = render(<BirthdayWidget />)
  expect(screen.getByRole('status')).toBeVisible()
  useAuthedSWR.mockReturnValue({ error: new Error('Offline'), mutate })
  view.rerender(<BirthdayWidget />)
  fireEvent.click(screen.getByText('Retry'))
  expect(mutate).toHaveBeenCalledTimes(1)
  useAuthedSWR.mockReturnValue({ data: { data: [] } })
  view.rerender(<BirthdayWidget />)
  expect(screen.getByText('No upcoming birthdays.')).toBeVisible()
})
