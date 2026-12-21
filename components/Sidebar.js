'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { handleSessionExpired, getCurrentUser } from '@/utils/userHelper'
import { useSocket } from '@/contexts/SocketContext'
import { useCompanyFeatures } from '@/contexts/CompanyFeaturesContext'
import IconStrip from './sidebar/IconStrip'
import SlidingSidebar from './sidebar/SlidingSidebar'

export default function Sidebar({ isOpen, setIsOpen, setIsCollapsed }) {
  const [user, setUser] = useState(null)
  const [mounted, setMounted] = useState(false)
  const [isDepartmentHead, setIsDepartmentHead] = useState(false)
  const [isTeamLeader, setIsTeamLeader] = useState(false)
  const [isDesktop, setIsDesktop] = useState(false)
  const { subscribe, isConnected } = useSocket()
  const { features: companyFeatures } = useCompanyFeatures()
  const sidebarDebounceRef = useRef(null)
  const wasConnectedRef = useRef(null) // null = never connected yet

  // Sliding sidebar state for desktop
  const [slidingSidebarOpen, setSlidingSidebarOpen] = useState(false)
  const [activeSubmenu, setActiveSubmenu] = useState(null)
  const [activeMenuIndex, setActiveMenuIndex] = useState(null)

  useEffect(() => {
    if (isDesktop) setIsCollapsed(!slidingSidebarOpen)
  }, [isDesktop, slidingSidebarOpen, setIsCollapsed])

  // Sidebar pending counts
  const [sidebarCounts, setSidebarCounts] = useState({
    projects: 0,
    tasks: 0,
    leaves: 0,
    attendance: 0,
    expenses: 0,
    helpdesk: 0,
    notifications: 0
  })

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)')
    const sync = () => {
      setIsDesktop(media.matches)
      if (media.matches) setIsOpen(false)
      else setSlidingSidebarOpen(false)
    }
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [setIsOpen])

  // Load user only once on mount
  useEffect(() => {
    setMounted(true)
    const userData = localStorage.getItem('user')
    if (userData) {
      const parsedUser = JSON.parse(userData)
      setUser(parsedUser)
      if (parsedUser?.role === 'team_leader') setIsTeamLeader(true)
      checkDepartmentHead()
    }

    const handleUserUpdate = (event) => {
      setUser(event?.detail || getCurrentUser())
    }

    window.addEventListener('talio:user-updated', handleUserUpdate)

    return () => {
      window.removeEventListener('talio:user-updated', handleUserUpdate)
    }
  }, [])

  // Check if user is a department head
  const checkDepartmentHead = async () => {
    try {
      const token = localStorage.getItem('token')
      if (!token) return

      const response = await fetch('/api/team/check-head', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      // Handle 401 - session expired
      if (response.status === 401) {
        handleSessionExpired()
        return
      }

      const data = await response.json()
      if (data.success && data.isDepartmentHead) {
        setIsDepartmentHead(true)
      }
      if (data.success && data.isTeamLeader) {
        setIsTeamLeader(true)
      }
    } catch (error) {
      console.error('Error checking department head:', error)
    }
  }

  // Fetch sidebar pending counts
  const fetchSidebarCounts = useCallback(async () => {
    try {
      const token = localStorage.getItem('token')
      if (!token) return

      const response = await fetch('/api/sidebar/counts', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      // Handle 401 - session expired
      if (response.status === 401) {
        handleSessionExpired()
        return
      }

      const data = await response.json()
      console.log('[DEBUG] sidebar counts from server:', data.data)

      if (data.success) {
        setSidebarCounts(data.data)
      }
    } catch (error) {
      console.error('Error fetching sidebar counts:', error)
    }
  }, [])

  // Debounced sidebar fetch - prevents rapid-fire API calls
  const debouncedFetchSidebarCounts = useCallback(() => {
    if (sidebarDebounceRef.current) clearTimeout(sidebarDebounceRef.current)
    sidebarDebounceRef.current = setTimeout(() => {
      fetchSidebarCounts()
    }, 500)
  }, [fetchSidebarCounts])

  // Fetch counts on mount and listen for real-time updates (pure event-driven, zero polling)
  useEffect(() => {
    if (mounted && user) {
      fetchSidebarCounts()

      // Listen for server-pushed sidebar count updates instead of polling
      const unsubscribe = subscribe('sidebar.counts.updated', (data) => {
        console.log('[Sidebar] Received sidebar.counts.updated event')
        debouncedFetchSidebarCounts()
      })

      return () => {
        if (unsubscribe) unsubscribe()
        if (sidebarDebounceRef.current) clearTimeout(sidebarDebounceRef.current)
      }
    }
  }, [mounted, user, fetchSidebarCounts, subscribe, debouncedFetchSidebarCounts])

  // Re-fetch on socket reconnect to catch any events missed during disconnect
  // null→true (first connect): skip (mount useEffect already fetches)
  // true→false (disconnect): no-op
  // false→true (reconnect): re-fetch to sync missed events
  useEffect(() => {
    if (mounted && user && isConnected && wasConnectedRef.current === false) {
      console.log('[Sidebar] Socket reconnected - syncing sidebar counts')
      fetchSidebarCounts()
    }
    wasConnectedRef.current = isConnected
  }, [isConnected, mounted, user, fetchSidebarCounts])

  // Handle expand click from icon strip
  const handleIconStripExpand = (submenuName, menuIndex) => {
    setSlidingSidebarOpen(true)
    setActiveSubmenu(submenuName)
    // Pass the menu index so SlidingSidebar can scroll to it
    setActiveMenuIndex(menuIndex)
  }

  if (!mounted) {
    return null
  }

  return (
    <>
      {isDesktop && <IconStrip
        isHidden={slidingSidebarOpen}
        onExpandClick={handleIconStripExpand}
        sidebarCounts={sidebarCounts}
        isDepartmentHead={isDepartmentHead}
        isTeamLeader={isTeamLeader}
        companyFeatures={companyFeatures}
      />}
      <SlidingSidebar
        key={isDesktop ? 'desktop' : 'compact'}
        compact={!isDesktop}
        isOpen={isDesktop ? slidingSidebarOpen : isOpen}
        setIsOpen={isDesktop ? setSlidingSidebarOpen : setIsOpen}
        activeSubmenu={isDesktop ? activeSubmenu : null}
        setActiveSubmenu={setActiveSubmenu}
        activeMenuIndex={isDesktop ? activeMenuIndex : null}
        sidebarCounts={sidebarCounts}
        isDepartmentHead={isDepartmentHead}
        isTeamLeader={isTeamLeader}
        companyFeatures={companyFeatures}
      />
      {isDesktop && <div className="talio-sidebar-spacer hidden lg:block flex-shrink-0" />}
    </>
  )
}
