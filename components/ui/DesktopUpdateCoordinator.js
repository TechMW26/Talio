'use client'

import { useEffect, useRef, useState } from 'react'
import LinuxDownloads from './LinuxDownloads'
import { useRouter, usePathname } from 'next/navigation'
import {
  clearDesktopUpdateAttempt, findDesktopUpdate, previousInstallFailed, rememberDesktopPage,
  startDesktopUpdate, subscribeToDesktopUpdates, supportsDesktopInstall, takeUpdatedPage, windowsInstallerUrl,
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

export default function DesktopUpdateCoordinator({ children }) {
  const router = useRouter()
  const pathname = usePathname()
  const retry = useRef(null)
  const [gate, setGate] = useState(null)
  const [failed, setFailed] = useState(null)
  const [dismissed, setDismissed] = useState(null)

  useEffect(() => {
    const api = window.electronAPI
    if (!api?.getAppInfo || window.top !== window || window.opener ||
        location.origin !== 'https://app.talio.in') {
      setGate(false)
      return
    }

    let disposed = false
    let lastCheck = 0
    let info
    let request
    let stopRestoring
    let coldStart = true
    let blocked = true
    let retryTimer
    let handoffTimer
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
      if (!blocked && info?.isPackaged) rememberDesktopPage()
    }

    function fail() {
      if (disposed || !blocked) return
      clearTimeout(handoffTimer)
      handoffTimer = null
      setGate({ error: true })
      retryTimer = setTimeout(() => check(true), 30000)
    }

    async function check(force = false) {
      if (disposed || request || handoffTimer || (!force && Date.now() - lastCheck < 60000)) return
      clearTimeout(retryTimer)
      if (blocked) setGate({ checking: true })
      const controller = new AbortController()
      request = controller
      const timeout = setTimeout(() => {
        controller.abort()
        request = null
        fail()
      }, 12000)
      try {
        const received = info ?? await api.getAppInfo()
        if (disposed || controller.signal.aborted) return
        if (!received) throw new Error('Missing app information')
        if (!received.isPackaged) {
          blocked = false
          setGate(false)
          return
        }
        info = received
        // Only defer a background install while work is in progress. Never
        // wait for focus, a dashboard redirect or permission dialogs at boot.
        if (!blocked && (busy() || hasDraft())) return
        lastCheck = Date.now()
        const version = await findDesktopUpdate(info, controller.signal)
        if (disposed || controller.signal.aborted) return
        if (!version) {
          blocked = false
          setFailed(null)
          setGate(false)
          const page = takeUpdatedPage(info.version, info.updatedFrom)
          if (page) stopRestoring = restorePage(router, page)
          coldStart = false
          return
        }
        // The last launch tried this update and Talio is still on the old
        // version: let people work instead of closing the app again.
        if (previousInstallFailed(info.version, version) ||
            (info.platform === 'win32' && info.failedUpdateVersion === version)) {
          blocked = false
          setGate(false)
          setFailed({ version, info })
          coldStart = false
          return
        }
        setFailed(null)
        if (!blocked && (busy() || hasDraft())) {
          lastCheck = 0
          return
        }
        blocked = true
        if (!supportsDesktopInstall(api, info)) {
          setGate({ manual: true, version, info })
          return
        }
        setGate({ version })
        // Shipped Electron versions can reject loadFile with the previous
        // document's ERR_ABORTED if startUpdate races its initial navigation.
        if (document.readyState !== 'complete') {
          await new Promise(resolve => {
            window.addEventListener('load', resolve, { once: true, signal: controller.signal })
            controller.signal.addEventListener('abort', resolve, { once: true })
          })
        }
        if (disposed || controller.signal.aborted) return
        await startDesktopUpdate(api, info.version, version, true, coldStart)
        if (disposed || controller.signal.aborted) return
        // Older bridges report success before navigating. If this document
        // is still here after the deadline, offer recovery instead of access.
        handoffTimer = setTimeout(fail, 12000)
      } catch {
        if (!controller.signal.aborted) fail()
      } finally {
        if (request === controller) request = null
        clearTimeout(timeout)
      }
    }

    const resume = () => check(blocked)
    const reconnect = () => check(true)
    retry.current = reconnect
    const visibility = () => {
      if (document.hidden) lastCheck = 0
      else check(true)
    }
    const unsubscribe = subscribeToDesktopUpdates(api, event => {
      if (event?.status === 'available') check(true)
    })
    check(true)
    const interval = setInterval(resume, CHECK_INTERVAL)
    window.addEventListener('focus', resume)
    window.addEventListener('online', reconnect)
    window.addEventListener('pagehide', remember)
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('input', trackEdit, true)
    return () => {
      disposed = true
      request?.abort()
      clearTimeout(retryTimer)
      clearTimeout(handoffTimer)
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

  // Keep public pages server-rendered. Do not mount the launch redirect,
  // login or workspace until the desktop check has resolved.
  if (gate === null) return /^\/(?:dashboard(?:\/|$)|login(?:\/|$)|$)/.test(pathname) ? null : children
  if (!gate) return failed && failed.version !== dismissed ? <>
    {children}
    <div role="status" className="fixed bottom-4 left-1/2 z-[100300] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-3 rounded-2xl border border-white/15 bg-[#18181b] px-4 py-3 text-sm text-white shadow-lg">
      {failed.info.platform === 'win32' ? <>
        <WindowsInstaller {...failed} compact />
        <button type="button" aria-label="Dismiss update notice" className="px-2 py-1 text-xl" onClick={() => setDismissed(failed.version)}>×</button>
      </> : <>
        <span>Talio v{failed.version} update could not be installed. You can keep working or try again.</span>
        <button type="button" className="rounded-full bg-[#91d4bd] px-4 py-1 text-[#08211c]" onClick={() => {
          clearDesktopUpdateAttempt()
          setFailed(null)
          retry.current?.()
        }}>Try again</button>
      </>}
    </div>
  </> : children
  return (
    <main className="fixed inset-0 z-[100300] flex items-center justify-center overflow-auto bg-[#09090b] p-6 text-center text-white">
      <section className="max-w-md space-y-5" role={gate.error ? 'alert' : 'status'}>
        <p className="text-xs font-semibold uppercase tracking-widest text-[#91d4bd]">Talio Desktop</p>
        <h1 className="text-2xl font-semibold">
          {gate.error ? 'Couldn’t start the update' : gate.manual ? 'Update required' :
            gate.version ? 'Updating to v' + gate.version : 'Checking for updates…'}
        </h1>
        {gate.error ? <>
          <p className="text-sm text-zinc-300">Check your connection. Talio will retry automatically.</p>
          <button type="button" className="rounded-full bg-[#91d4bd] px-5 py-2 text-[#08211c]" onClick={() => retry.current?.()}>Try again</button>
        </> : gate.manual && gate.info.platform === 'win32' ? <WindowsInstaller {...gate} /> : gate.manual ? <>
          <p>Install Talio {gate.version} and reopen the app to continue.</p>
          {gate.info.platform === 'linux'
            ? <LinuxDownloads version={gate.version} arch={gate.info.arch} />
            : <a className="underline" href={'https://github.com/TechMW26/Talio/releases/tag/v' + gate.version} target="_blank" rel="noopener noreferrer">Download update</a>}
        </> : <progress aria-label="Preparing update" className="h-1 w-44 accent-[#91d4bd]" />}
      </section>
    </main>
  )
}

function WindowsInstaller({ info, version, compact = false }) {
  return (
    <>
      <p className="font-semibold">Installed v{info.version} → Available v{version}</p>
      {!compact && <p className="text-sm leading-relaxed text-zinc-300">
        Download the installer once. When you’re off shift, save your work,
        quit Talio from the system tray, run setup and reopen Talio.
      </p>}
      <a href={windowsInstallerUrl(version)} target="_blank" rel="noopener noreferrer"
        className="inline-block rounded-full bg-[#91d4bd] px-5 py-2 text-sm font-semibold text-[#08211c]">
        Download Windows installer
      </a>
    </>
  )
}
