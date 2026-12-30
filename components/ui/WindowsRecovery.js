'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'

const labels = {
  connected: 'Connected',
  disabled: 'Off in the Talio tray menu',
  paused: 'Paused. Restart Talio or contact IT.',
  unavailable: 'Unavailable. Contact IT.',
}

async function notificationWorker() {
  if (!navigator.serviceWorker?.getRegistrations) return 'Not supported'
  const registrations = await navigator.serviceWorker.getRegistrations()
  for (const registration of registrations) {
    for (const worker of [registration.active, registration.waiting, registration.installing]) {
      if (!worker) continue
      const url = new URL(worker.scriptURL)
      if (url.origin === location.origin && url.pathname === '/firebase-messaging-sw.js') {
        return worker.state === 'activated' ? 'Registered' : 'Not active yet'
      }
    }
  }
  return 'Not registered (optional)'
}

export function WindowsRecoveryCheck({ warning = false }) {
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function check() {
    setBusy(true)
    setError(false)
    let timer
    try {
      const api = window.electronAPI
      const [status, worker] = await Promise.race([
        Promise.all([api.getWindowsRecovery?.(), notificationWorker()]),
        new Promise((_, reject) => { timer = setTimeout(reject, 5000) }),
      ])
      if (api.getWindowsRecovery && !Object.hasOwn(labels, status?.recovery)) throw Error()
      setResult({ recovery: labels[status?.recovery] || 'Update Talio to check recovery', worker })
    } catch {
      setError(true)
    } finally {
      clearTimeout(timer)
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="font-semibold">{warning ? 'Talio reopened after an interruption.' : 'Windows desktop check'}</p>
        {busy ? <p>Checking…</p> : error ? <p>Couldn’t check services. Retry or contact IT.</p> :
          result ? <><p>Crash recovery: {result.recovery}</p><p>Notification worker: {result.worker}</p></> :
            <p>Check crash recovery and notification registration.</p>}
      </div>
      <button type="button" disabled={busy} onClick={check}
        className="rounded-xl border border-current px-4 py-2 font-semibold disabled:opacity-60">
        {error ? 'Retry' : result ? 'Check again' : warning ? 'Proceed' : 'Check now'}
      </button>
    </div>
  )
}

export function WindowsRecoveryNotice() {
  const dashboard = usePathname()?.startsWith('/dashboard')
  const [visible, setVisible] = useState(false)
  const seen = useRef(0)
  useEffect(() => {
    const api = window.electronAPI
    if (!dashboard || !api?.getWindowsRecovery) return
    let cancelled = false
    const refresh = async () => {
      try {
        const time = (await api.getWindowsRecovery())?.interruptedAt
        if (cancelled || !time || time === seen.current) return
        seen.current = time
        setVisible(true)
      } catch { /* Read-only status is optional. Never block the dashboard. */ }
    }
    const unsubscribe = api.onWindowsRecovery?.(refresh)
    refresh()
    return () => { cancelled = true; unsubscribe?.(); setVisible(false) }
  }, [dashboard])
  if (!dashboard || !visible) return null
  return (
    <aside role="alert" className="fixed inset-x-4 bottom-5 z-[10000] mx-auto max-w-xl rounded-2xl border border-red-400 bg-red-950 p-4 pr-11 text-red-50 shadow-xl">
      <button type="button" aria-label="Dismiss warning" onClick={() => setVisible(false)}
        className="absolute right-2 top-2 h-8 w-8 text-xl">×</button>
      <WindowsRecoveryCheck warning />
    </aside>
  )
}
