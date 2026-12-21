'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useTheme } from '@/contexts/ThemeContext'
import { useUnreadMessages } from '@/contexts/UnreadMessagesContext'
import { usePageTransition } from '@/contexts/PageTransitionContext'
import { useCompanyFeatures } from '@/contexts/CompanyFeaturesContext'
import { useMiraChat } from '@/contexts/MiraChatContext'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import MiraAccessBoundary from './MiraAccessBoundary'
import MiraPet from './ui/MiraPet'
import UnreadBadge from './UnreadBadge'

export default function BottomNav() {
  const viewport = useDashboardViewport()
  return viewport === 'phone' ? <PillNav /> : null
}

function MiraShortcut() {
  const { isOpen, openChat, isThinking } = useMiraChat()
  return (
    <button type="button" className="pill-nav__logo pill-nav__surface" data-mira-sphere="true"
      aria-label={isOpen ? 'Return to MIRA conversation' : 'Ask Mira'} aria-expanded={isOpen}
      onClick={() => openChat()}>
      <MiraPet size={48} isThinking={isThinking} />
    </button>
  )
}

// React Bits PillNav: split logo, icon-only pills, fill and active dot.
// The dashboard drawer owns the full menu, so the shortcuts never collapse.
function PillNav() {
  const pathname = usePathname()
  const router = useRouter()
  const { isDarkMode } = useTheme()
  const { unreadCount } = useUnreadMessages()
  const { startNavigation, isNavigating, targetPath } = usePageTransition()
  const { isFeatureEnabled } = useCompanyFeatures()

  // Use targetPath for optimistic active state during navigation
  const effectivePath = (isNavigating && targetPath) ? targetPath : pathname

  const navItems = [
    {
      name: 'Home',
      icon: '/assets/Bottom Bar/proicons_home.svg',
      path: '/dashboard',
      active: effectivePath === '/dashboard'
    },
    {
      name: 'My Tasks',
      icon: '/assets/Bottom Bar/Frame 69.svg',
      path: '/dashboard/projects/my-tasks',
      featureKey: 'projects',
      active: effectivePath.startsWith('/dashboard/projects')
    },
    {
      name: 'Chat',
      icon: '/assets/Bottom Bar/proicons_chat.svg',
      path: '/dashboard/chat',
      featureKey: 'teamChat',
      active: effectivePath.startsWith('/dashboard/chat')
    },
    {
      name: 'Leave',
      icon: '/assets/Bottom Bar/proicons_calendar.svg',
      path: '/dashboard/leave',
      featureKey: 'leaveManagement',
      active: effectivePath.startsWith('/dashboard/leave')
    },
    {
      name: 'Ideas',
      icon: '/assets/Bottom Bar/proicons_lightbulb.svg',
      path: '/dashboard/sandbox',
      featureKey: 'ideas',
      active: effectivePath.startsWith('/dashboard/sandbox')
    }
  ].filter((item) => !item.featureKey || isFeatureEnabled(item.featureKey))

  const handleNavPress = (path) => {
    if (path !== pathname) {
      startNavigation(path)
    }
    router.push(path)
  }

  return (
    <nav aria-label="Quick navigation" className="talio-bottom-nav pill-nav">
      <MiraAccessBoundary><MiraShortcut /></MiraAccessBoundary>
      <div className="pill-nav__bar pill-nav__surface">
        {navItems.map(item => (
          <div className="pill-nav__slot" key={item.path}>
            <button type="button" className="pill-nav__item" title={item.name} aria-label={item.name}
              aria-description={item.name === 'Chat' && unreadCount > 0 ? `${unreadCount} unread` : undefined}
              aria-current={item.active ? 'page' : undefined} onClick={() => handleNavPress(item.path)}>
              <span className="pill-nav__fill" aria-hidden="true" />
              <img className="pill-nav__face" src={item.icon} alt="" width={22} height={22}
                style={{ filter: Boolean(isDarkMode) !== item.active ? 'brightness(0) invert(1)' : 'brightness(0)' }} />
            </button>
            {item.name === 'Chat' && unreadCount > 0 && <UnreadBadge count={unreadCount} />}
          </div>
        ))}
      </div>
    </nav>
  )
}

