import { render, screen, fireEvent, act } from '@testing-library/react'
import Header from '@/components/Header'
import BottomNav from '@/components/BottomNav'

const push = jest.fn(), openChat = jest.fn(), startNavigation = jest.fn()
let allowed, media
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push }), usePathname: () => '/dashboard/projects/my-tasks',
}))
jest.mock('next/link', () => 'a')
jest.mock('next/image', () => 'img')
jest.mock('@heroui/react', () => ({ Button: 'button' }))
jest.mock('@/components/HeaderSearch', () => function Search() { return <input role="combobox" /> })
jest.mock('@/components/ui/MiraPet', () => function Avatar() { return <span data-testid="avatar" /> })
jest.mock('@/components/MiraWakeReminder', () => () => null)
jest.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ theme: { primary: {} } }) }))
jest.mock('@/contexts/FocusTimerContext', () => ({ useFocusTimer: () => ({ running: false }) }))
jest.mock('@/contexts/MiraChatContext', () => ({ useMiraChat: () => ({ openChat }) }))
jest.mock('@/contexts/UnreadMessagesContext', () => ({ useUnreadMessages: () => ({ unreadCount: 0 }) }))
jest.mock('@/contexts/PageTransitionContext', () => ({ usePageTransition: () => ({ startNavigation }) }))
jest.mock('@/contexts/CompanyFeaturesContext', () => ({
  useCompanyFeatures: () => ({ features: {}, miraAccess: { allowed }, isFeatureEnabled: key => key !== 'ideas' }),
}))

const originalMedia = window.matchMedia
beforeEach(() => {
  allowed = true
  media = { matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() }
  window.matchMedia = () => media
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
  allowed = false
  render(<><Header /><BottomNav /></>)
  expect(screen.queryByRole('button', { name: 'Ask Mira' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Ideas' })).toBeNull()
  expect(screen.getByRole('button', { name: 'My Tasks' })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
  expect(startNavigation).toHaveBeenCalledWith('/dashboard/leave')
  expect(push).toHaveBeenCalledWith('/dashboard/leave')
})
