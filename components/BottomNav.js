'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useTheme } from '@/contexts/ThemeContext'
import { useUnreadMessages } from '@/contexts/UnreadMessagesContext'
import { usePageTransition } from '@/contexts/PageTransitionContext'
import { useCompanyFeatures } from '@/contexts/CompanyFeaturesContext'
import UnreadBadge from './UnreadBadge'

export default function BottomNav() {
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
      name: 'Projects',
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
    <nav aria-label="Quick navigation" className="talio-bottom-nav md:hidden">
      {navItems.map(item => (
        <button key={item.path} type="button" aria-current={item.active ? 'page' : undefined}
          onClick={() => handleNavPress(item.path)}>
          <span className="relative">
            <img src={item.icon} alt="" width={22} height={22}
              style={{ filter: isDarkMode ? 'brightness(0) invert(1)' : 'brightness(0)' }} />
            {item.name === 'Chat' && unreadCount > 0 && (
              <UnreadBadge count={unreadCount} className="-top-1 -right-3" />
            )}
          </span>
          {item.name === 'Projects' ? 'My Tasks' : item.name}
        </button>
      ))}
    </nav>
  )
}

