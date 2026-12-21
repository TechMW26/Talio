import { render, screen, fireEvent, act } from '@testing-library/react'
import Header from '@/components/Header'
import BottomNav from '@/components/BottomNav'

const push = jest.fn(), openChat = jest.fn(), startNavigation = jest.fn()
let allowed, media, phone, unreadCount
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push }), usePathname: () => '/dashboard/projects/my-tasks',
}))
jest.mock('next/link', () => function Link({ prefetch, ...props }) { return <a {...props} /> })
jest.mock('next/image', () => function Image({ priority, ...props }) { return <img {...props} /> })
jest.mock('@heroui/react', () => ({ Button: ({ isIconOnly, onPress, ...props }) => <button {...props} onClick={onPress} /> }))
jest.mock('@/components/HeaderSearch', () => function Search() { return <input role="combobox" /> })
jest.mock('robot-heads', () => ({ RobotHead: () => <span data-testid="avatar" /> }))
jest.mock('@/components/MiraWakeReminder', () => () => null)
jest.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ theme: { primary: {} }, themes: { default: {} } }) }))
jest.mock('@/contexts/FocusTimerContext', () => ({ useFocusTimer: () => ({ running: false }) }))
jest.mock('@/contexts/MiraChatContext', () => ({ useMiraChat: () => ({ openChat }) }))
jest.mock('@/contexts/UnreadMessagesContext', () => ({ useUnreadMessages: () => ({ unreadCount }) }))
jest.mock('@/contexts/PageTransitionContext', () => ({ usePageTransition: () => ({ startNavigation }) }))
jest.mock('@/contexts/CompanyFeaturesContext', () => ({
  useCompanyFeatures: () => ({ features: {}, miraAccess: { allowed }, isFeatureEnabled: key => key !== 'ideas' }),
}))

const originalMedia = window.matchMedia
beforeEach(() => {
  jest.clearAllMocks()
  allowed = true
  unreadCount = 0
  phone = { matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }
  media = { matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() }
  window.matchMedia = query => query.includes('767px') ? phone : media
})
afterEach(() => { window.matchMedia = originalMedia })

test('compact header exposes menu state, branding and one search without mounting the 3D avatar', () => {
  const toggleSidebar = jest.fn()
  const view = render(<Header toggleSidebar={toggleSidebar} sidebarOpen={false} />)
  expect(screen.getByRole('link', { name: 'Talio home' })).toHaveAttribute('href', '/dashboard')
  expect(screen.getByAltText('Talio')).toHaveAttribute('src', '/assets/logo.png')
  const menu = screen.getByRole('button', { name: 'Open menu' })
  expect(menu).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(menu)
  expect(toggleSidebar).toHaveBeenCalledTimes(1)
  view.rerender(<Header toggleSidebar={toggleSidebar} sidebarOpen />)
  expect(menu).toHaveAttribute('aria-expanded', 'true')
  const input = screen.getByRole('combobox')
  expect(screen.queryByTestId('avatar')).toBeNull()
  expect(screen.getByRole('img', { name: 'Mira idle' })).toHaveClass('mira-strands')
  fireEvent.click(screen.getByRole('button', { name: 'Ask Mira' }))
  expect(openChat).toHaveBeenCalledTimes(1)
  const sync = media.addEventListener.mock.calls[0][1]
  media.matches = false
  act(() => sync())
  expect(screen.getByTestId('avatar')).toBeInTheDocument()
  expect(screen.getByRole('combobox')).toBe(input)
  view.unmount()
  expect(media.removeEventListener).toHaveBeenCalledWith('change', sync)
})

test('mobile navigation respects feature access and marks the current destination', () => {
  phone.matches = true
  allowed = false
  render(<><Header /><BottomNav /></>)
  expect(screen.queryByRole('button', { name: 'Ask Mira' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Ideas' })).toBeNull()
  expect(screen.getByRole('button', { name: 'My Tasks' })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
  expect(startNavigation).toHaveBeenCalledWith('/dashboard/leave')
  expect(push).toHaveBeenCalledWith('/dashboard/leave')
})

test('phone separates Mira from team chat, then moves the orb to the tablet header on resize', () => {
  phone.matches = true
  unreadCount = 100
  render(<><Header /><BottomNav /></>)
  const bar = screen.getByRole('navigation', { name: 'Quick navigation' })
  const buttons = Array.from(bar.querySelectorAll('button'))
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual(['Ask Mira', 'Home', 'My Tasks', 'Chat', 'Leave'])
  expect(buttons.every(button => !button.textContent)).toBe(true)
  expect(buttons[0].querySelector('.mira-strands')).not.toBeNull()
  fireEvent.click(buttons[0])
  expect(openChat).toHaveBeenCalledTimes(1)
  expect(push).not.toHaveBeenCalled()
  expect(screen.getByText('99+')).toBeInTheDocument()
  fireEvent.click(buttons[3])
  expect(push).toHaveBeenCalledWith('/dashboard/chat')
  phone.matches = false
  act(() => phone.addEventListener.mock.calls[0][1]())
  expect(bar).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Ask Mira' })).toHaveClass('talio-mobile-mira')
  expect(screen.queryByTestId('avatar')).toBeNull()
})
