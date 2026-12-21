import { act, fireEvent, render, screen } from '@testing-library/react'
import NotificationToaster from '@/components/ui/NotificationToaster'
import { toast } from 'react-hot-toast'

beforeEach(() => { jest.useFakeTimers() })
afterEach(() => {
  act(() => toast.remove())
  jest.useRealTimers()
})

const button = name => screen.getByRole('button', { name })

test('standard feedback preserves the message and offers explicit dismissal', () => {
  render(<NotificationToaster />)
  act(() => { toast.success('Saved successfully') })
  expect(screen.getByText('Saved successfully')).toBeInTheDocument()
  fireEvent.click(button('Dismiss message'))
  expect(screen.queryByText('Saved successfully')).toBeNull()
})

test('feedback stacks by type, pauses during review, and clears only the selected group', () => {
  render(<NotificationToaster />)
  act(() => {
    toast.error('Offline', { duration: Infinity })
    for (let i = 1; i <= 8; i++) toast.success(`Saved ${i}`)
  })
  expect(screen.getByText('Offline')).toBeInTheDocument()
  fireEvent.click(button('Expand 8 confirmations'))
  fireEvent.click(button('Next notification'))
  act(() => { jest.advanceTimersByTime(9000) })
  expect(screen.getByText('Saved 7')).toBeInTheDocument()
  act(() => { toast.success('New arrival') })
  expect(screen.getByText('Saved 7')).toBeInTheDocument()
  fireEvent.keyDown(button('Next notification'), { key: 'End' })
  expect(screen.getByText('Saved 1')).toBeInTheDocument()
  fireEvent.keyDown(button('Next notification'), { key: 'Escape' })
  expect(button('Expand 9 confirmations')).toHaveFocus()
  fireEvent.click(button('Dismiss all 9 confirmations'))
  expect(screen.queryByText('Saved 1')).toBeNull()
  expect(screen.getByText('Offline')).toBeInTheDocument()
  act(() => { toast.success('Temporary') })
  act(() => { jest.advanceTimersByTime(2100) })
  expect(screen.queryByText('Temporary')).toBeNull()
})

test('updating a loading ID moves it out of the group; custom actions still work', () => {
  render(<NotificationToaster />)
  act(() => {
    toast.loading('Upload A', { id: 'a' })
    toast.loading('Upload B', { id: 'b' })
  })
  expect(button('Expand 2 in progress')).toBeInTheDocument()
  act(() => { toast.success('A sent', { id: 'a' }) })
  expect(screen.getByText('Upload B')).toBeInTheDocument()
  expect(screen.getByText('A sent')).toBeInTheDocument()
  act(() => {
    for (const id of ['one', 'two']) toast.custom(t =>
      <button onClick={() => toast.dismiss(t.id)}>Close {id}</button>, { id })
  })
  fireEvent.click(button('Expand 2 notifications'))
  fireEvent.click(button('Close two'))
  expect(button('Close one')).toBeInTheDocument()
})

test('removing a focused card resumes expiry for the remaining toast', () => {
  render(<NotificationToaster />)
  act(() => {
    toast.success('First')
    toast.success('Second')
  })
  fireEvent.click(button('Expand 2 confirmations'))
  const dismiss = button('Dismiss message')
  fireEvent.mouseEnter(dismiss)
  act(() => dismiss.focus())
  fireEvent.click(dismiss)
  expect(screen.getByText('First')).toBeVisible()
  act(() => { jest.advanceTimersByTime(2100) })
  expect(screen.queryByText('First')).toBeNull()
})
