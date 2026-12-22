import { act, render, screen } from '@testing-library/react'
import { ActionableToastProvider } from '@/contexts/ActionableToastContext'
import { playNotificationSound } from '@/lib/notificationSounds'

const mockListeners = {}
const mockSocket = {
  on: (name, callback) => { mockListeners[name] = callback },
  off: name => { delete mockListeners[name] },
}
jest.mock('@/contexts/SocketContext', () => ({ useSocket: () => ({ socket: mockSocket, isConnected: true }) }))
jest.mock('@/lib/notificationSounds', () => ({ playNotificationSound: jest.fn(), NotificationSoundTypes: { CHIME: 'chime' } }))
jest.mock('@/utils/userHelper', () => ({ handleSessionExpired: jest.fn() }))
jest.mock('@/components/ActionableToast', () => ({ notification }) => <div>{notification.title}</div>)

test('a repeated meeting event renders and chimes once; a different invitation can still chime', () => {
  render(<ActionableToastProvider><div>Dashboard</div></ActionableToastProvider>)
  const emit = id => mockListeners['actionable-notification']({
    notification: { _id: id, type: 'meeting_invitation', title: 'Standup', status: 'pending' },
  })
  act(() => { emit('n1'); emit('n1') })
  expect(screen.getAllByText('Standup')).toHaveLength(1)
  expect(playNotificationSound).toHaveBeenCalledTimes(1)
  act(() => { emit('n2') })
  expect(playNotificationSound).toHaveBeenCalledTimes(2)
})
