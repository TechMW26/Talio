import { act, fireEvent, render, screen } from '@testing-library/react'
import { InAppNotificationProvider, useInAppNotification } from '@/contexts/InAppNotificationContext'
import { ActionableToastProvider, useActionableToast } from '@/contexts/ActionableToastContext'
import NotificationToaster from '@/components/ui/NotificationToaster'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard', useRouter: () => ({ push: mockPush }) }))
jest.mock('@/contexts/SocketContext', () => ({ useSocket: () => ({ isConnected: true, onNewMessage: () => () => {} }) }))
jest.mock('@/contexts/ChatWidgetContext', () => ({ useChatWidget: () => ({}) }))
jest.mock('@/lib/notificationSounds', () => ({}))
jest.mock('@/utils/userHelper', () => ({}))
jest.mock('@/utils/audio', () => ({}))
jest.mock('@/components/ui/Loader', () => () => null)

const button = name => screen.getByRole('button', { name })
let show, request
function Controls() {
  show = useInAppNotification().showNotification
  request = useActionableToast().showActionableToast
  return null
}
beforeEach(() => {
  jest.useFakeTimers()
  render(<NotificationToaster>
    <InAppNotificationProvider><ActionableToastProvider><Controls /></ActionableToastProvider></InAppNotificationProvider>
  </NotificationToaster>)
})
afterEach(() => { jest.useRealTimers() })

test('a burst has one compact stack, preserves the selected action and expires after review', () => {
  const task = n => show({ type: 'task_assigned', title: `Task ${n}`, url: `/task/${n}` }, false)
  act(() => {
    for (let i = 1; i <= 40; i++) task(i)
    show({ type: 'announcement', title: 'Office closed' }, false)
  })
  expect(button('Expand 40 task updates')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'View task' })).toBeNull()
  expect(screen.getByText('Office closed')).toBeInTheDocument()
  fireEvent.click(button('Expand 40 task updates'))
  fireEvent.keyDown(button('Next notification'), { key: 'ArrowRight' })
  act(() => { task(41) })
  act(() => { jest.advanceTimersByTime(10000) })
  expect(screen.queryByText('Office closed')).toBeNull()
  expect(screen.getByText('Task 39')).toBeInTheDocument()
  fireEvent.click(button('View task'))
  expect(mockPush).toHaveBeenCalledWith('/task/39')
  expect(button('Collapse 40 task updates')).toBeInTheDocument()
  fireEvent.pointerDown(document.body)
  act(() => { jest.advanceTimersByTime(8000) })
  expect(screen.queryByText('40 task updates')).toBeNull()
})

test('approval drafts survive navigation beyond five items, without a bulk decision', () => {
  act(() => {
    for (let i = 1; i <= 7; i++) request({
      _id: String(i), type: 'probation_approval', title: `Review ${i}`,
      actions: [{ id: 'reject', label: 'Reject', requiresReason: true }],
    })
  })
  expect(screen.queryByRole('button', { name: /Dismiss all/ })).toBeNull()
  fireEvent.click(button('Expand 7 probation reviews'))
  fireEvent.click(button('Reject'))
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'Draft for review 7' } })
  fireEvent.keyDown(input, { key: 'End' })
  expect(screen.getByRole('textbox')).toBe(input)
  fireEvent.keyDown(button('Next notification'), { key: 'End' })
  expect(screen.getByText('Review 1')).toBeVisible()
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(button('Next notification'))
  expect(screen.getByRole('textbox')).toHaveValue('Draft for review 7')
})
