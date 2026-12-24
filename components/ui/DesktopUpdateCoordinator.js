'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  findDesktopUpdate, rememberDesktopPage, startDesktopUpdate,
  subscribeToDesktopUpdates, supportsDesktopInstall, takeUpdatedPage,
} from '@/lib/platform/desktopUpdates'

const CHECK_INTERVAL = 5 * 60 * 1000

function busy() {
  return document.hidden || !document.hasFocus() || navigator.onLine === false ||
    /^\/dashboard\/(meetings\/room|whiteboard)(\/|$)/.test(location.pathname) ||
    Boolean(document.querySelector('[data-meeting-pip], [data-meeting-fullscreen], [data-meeting-camera-preview], [aria-modal="true"]'))
}

// DashboardLayout resets its scrolling main on route changes. Wait until
// the destination has mounted and its data has made the offset reachable.
function restorePage(router, page) {
  if (page.path !== '/dashboard') router.replace(page.path, { scroll: false })
  if (!(page.top > 0 && Number.isFinite(page.top))) return
  const stop = () => {
    clearInterval(timer)
    for (const event of events) window.removeEventListener(event, stop)
  }
  const events = ['wheel', 'pointerdown', 'keydown', 'touchstart']
  for (const event of events) window.addEventListener(event, stop)
  let retries = 80
  const timer = setInterval(() => {
    if (--retries <= 0) return stop()
    if (location.pathname !== page.path.split(/[?#]/)[0]) return
    const main = document.querySelector('main.dashboard-page-canvas')
    if (main && main.scrollHeight - main.clientHeight >= page.top) {
      main.scrollTop = page.top
      stop()
    }
  }, 100)
  return stop
}

export default function DesktopUpdateCoordinator() {
  const router = useRouter()
  useEffect(() => {
    const api = window.electronAPI
    if (!api?.getAppInfo || window.top !== window || window.opener ||
        location.origin !== 'https://app.talio.in') return

    let disposed = false
    let lastCheck = 0
    let info
    let request
    let stopRestoring
    let coldStart = true
    const edits = new Set()
    const trackEdit = event => {
      const field = event.target
      if (field.matches?.('textarea, input, select, [contenteditable="true"]')) edits.add(field)
    }
    const hasDraft = () => {
      for (const field of edits) {
        if (!field.isConnected || !(field.value ?? field.textContent)?.trim()) edits.delete(field)
      }
      return edits.size > 0
    }
    const remember = () => {
      if (info?.isPackaged) rememberDesktopPage()
    }

    async function check(force = false) {
      // / immediately redirects to the dashboard or login. Save the actual
      // landing route, not the transient loader.
      if (disposed || location.pathname === '/' || request || (!force && Date.now() - lastCheck < 60_000)) return
      const controller = new AbortController()
      request = controller
      // IPC promises on older builds can hang. Release the lock even if
      // getAppInfo or startUpdate never settles; ignore any late response.
      const timeout = setTimeout(() => {
        controller.abort()
        request = null
      }, 12_000)
      try {
        const received = info ?? await api.getAppInfo()
        if (disposed || !received?.isPackaged || controller.signal.aborted) return
        info = received
        const page = takeUpdatedPage(info.version)
        if (page) {
          stopRestoring = restorePage(router, page)
          coldStart = false
          return
        }
        if (!supportsDesktopInstall(api, info) || busy() || hasDraft()) return
        lastCheck = Date.now()
        const version = await findDesktopUpdate(info, controller.signal)
        if (disposed || controller.signal.aborted) return
        if (!version) {
          coldStart = false
          return
        }
        if (busy() || hasDraft()) {
          lastCheck = 0
          return
        }
        // Hand straight to the packaged progress screen, without prompting.
        await startDesktopUpdate(api, info.version, version, true, coldStart)
        coldStart = false
      } catch {
        // Retry transient failures automatically on reconnect or the next check.
      } finally {
        if (request === controller) request = null
        clearTimeout(timeout)
      }
    }

    const resume = () => check()
    const reconnect = () => check(true)
    const visibility = () => {
      if (document.hidden) lastCheck = 0
      else check(true)
    }
    const unsubscribe = subscribeToDesktopUpdates(api, event => {
      if (event?.status === 'available') check(true)
    })
    check()
    const interval = setInterval(resume, CHECK_INTERVAL)
    window.addEventListener('focus', resume)
    window.addEventListener('online', reconnect)
    window.addEventListener('pagehide', remember)
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('input', trackEdit, true)
    return () => {
      disposed = true
      request?.abort()
      stopRestoring?.()
      unsubscribe()
      clearInterval(interval)
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', reconnect)
      window.removeEventListener('pagehide', remember)
      document.removeEventListener('visibilitychange', visibility)
      document.removeEventListener('input', trackEdit, true)
    }
  }, [router])

  return null
}
