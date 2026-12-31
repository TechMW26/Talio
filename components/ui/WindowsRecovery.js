'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'

const labels = {
  connected: 'Connected',
  disabled: 'Off in the Talio tray menu. Select “Reopen after a crash” to review permissions.',
  paused: 'Paused. Restart Talio or contact IT.',
  unavailable: 'Unavailable. Ask IT to repair your Talio installation.',
}

export function WindowsRecoveryStep({ recovery, onCheck }) {
  const [guide, setGuide] = useState(false)
  const [asking, setAsking] = useState(false)
  const connected = recovery === 'connected'
  async function enable() {
    const api = window.electronAPI
    if (!api?.requestWindowsRecovery) {
      setGuide(true)
      onCheck()
      return
    }
    setAsking(true)
    try { await api.requestWindowsRecovery() }
    catch { setGuide(true) }
    finally { setAsking(false); onCheck() }
  }
  return <div className="w-full border-b border-default-200 pb-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-semibold">Crash recovery</h3>
      {connected ? <span className="text-sm text-success">Enabled</span> :
        recovery === 'disabled' && <button type="button" disabled={asking} onClick={enable}
          className="rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-60">
          {asking ? 'Waiting for permission…' : 'Enable recovery'}
        </button>}
    </div>
    {!connected && <p role="status" className="mt-2 text-sm leading-5 text-default-600">
      {recovery === 'disabled' ? (guide
        ? 'Right-click Talio in the Windows tray → Reopen after a crash → Allow.'
        : 'Allow Talio to reopen after an unexpected exit.') :
        recovery === 'unsupported' ? 'Update Talio Desktop to verify crash recovery.' :
        labels[recovery] || 'Waiting for Talio Desktop. If this continues, restart Talio.'}
    </p>}
    {recovery === 'unsupported' && <a className="text-sm underline" href="/download/windows" download>Download Talio for Windows</a>}
  </div>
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
        <p className="font-semibold">{warning || 'Windows desktop check'}</p>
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
  const [notice, setNotice] = useState('')
  const seen = useRef(0)
  useEffect(() => {
    const api = window.electronAPI
    if (!dashboard || !api?.getWindowsRecovery) return
    let cancelled = false
    let request = 0
    const refresh = async () => {
      const current = ++request
      try {
        const status = await api.getWindowsRecovery()
        if (cancelled || current !== request || !status) return
        const unavailable = ['paused', 'unavailable'].includes(status.recovery)
        if (status.interruptedAt && status.interruptedAt !== seen.current) {
          seen.current = status.interruptedAt
          setNotice('Talio reopened after an interruption.')
        } else if (unavailable) {
          setNotice('Windows crash recovery is unavailable.')
        } else {
          setNotice(previous => previous === 'Windows crash recovery is unavailable.' ? '' : previous)
        }
      } catch { /* Read-only status is optional. Never block the dashboard. */ }
    }
    const unsubscribe = api.onWindowsRecovery?.(refresh)
    refresh()
    return () => { cancelled = true; unsubscribe?.(); setNotice('') }
  }, [dashboard])
  if (!dashboard || !notice) return null
  return (
    <aside role="alert" className="fixed inset-x-4 bottom-5 z-[10000] mx-auto max-w-xl rounded-2xl border border-red-400 bg-red-950 p-4 pr-11 text-red-50 shadow-xl">
      <button type="button" aria-label="Dismiss warning" onClick={() => setNotice('')}
        className="absolute right-2 top-2 h-8 w-8 text-xl">×</button>
      <WindowsRecoveryCheck key={notice} warning={notice} />
    </aside>
  )
}
