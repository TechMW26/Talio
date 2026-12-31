'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { getToken, handleSessionExpired } from '@/utils/userHelper'
import { WindowsRecoveryStep } from './WindowsRecovery'

async function requestStatus(action, token) {
  const response = await fetch('/api/attendance/watchdog', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  })
  if (response.status === 401 && token === getToken()) handleSessionExpired()
  if (!response.ok) throw new Error('Watchdog check unavailable')
  const data = await response.json()
  if (typeof data.required !== 'boolean') throw new Error('Invalid Watchdog check')
  return data
}

function signOut() {
  const token = getToken()
  if (token) fetch('/api/auth/logout', {
    method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + token },
  }).catch(() => {})
  Promise.resolve(window.electronAPI?.logout?.()).catch(() => {})
  handleSessionExpired()
}

// The native modal keeps the whole document (including portals) inert. Keeping
// an already opened dashboard mounted preserves unsaved work on reconnect.
function SetupDialog({ children }) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    return () => node.close?.()
  }, [])
  return (
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-label="Set up Talio for Windows"
      onCancel={event => event.preventDefault()}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(480px,92vw)] max-w-none overflow-y-auto rounded-2xl border border-default-200 bg-content1 p-0 text-foreground shadow-xl backdrop:bg-background">
      <div className="flex max-h-[82dvh] flex-col">{children}</div>
    </dialog>
  )
}

async function recoveryStatus() {
  const api = window.electronAPI
  if (!api?.getWindowsRecovery) return 'unsupported'
  let timeout
  try {
    const result = await Promise.race([
      api.getWindowsRecovery(),
      new Promise(resolve => { timeout = setTimeout(resolve, 4000) }),
    ])
    return result?.recovery
  } catch { return 'unavailable' }
  finally { clearTimeout(timeout) }
}

export default function TalioWatchdog({ inline = false, children }) {
  const path = usePathname()
  const active = inline || path?.startsWith('/dashboard')
  const [windows, setWindows] = useState(null)
  const [status, setStatus] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [opened, setOpened] = useState(false)
  const pending = useRef(null)

  const check = useCallback(async (pair = false) => {
    const token = getToken()
    if (!token || pending.current) return
    const request = {}
    pending.current = request
    const current = () => pending.current === request && getToken() === token
    setBusy(true)
    try {
      const [{ code, ...next }, recovery] = await Promise.all([
        requestStatus(pair ? 'pair' : 'status', token), recoveryStatus(),
      ])
      if (!current()) return
      setStatus({ ...next, recovery })
      setFailed(false)
      if (!next.required || !next.enforced || (next.ready && recovery === 'connected')) setOpened(true)
      if (next.ready || !next.required) setMessage('')
      if (code) {
        try {
          await navigator.clipboard.writeText(code)
          if (current()) setMessage('Code copied. Paste it in Watchdog and select Connect within five minutes.')
        } catch { if (current()) setMessage('Allow clipboard access and try copying again.') }
      }
    } catch {
      if (current()) setFailed(true)
    } finally {
      if (pending.current === request) {
        pending.current = null
        setBusy(false)
      }
    }
  }, [])

  const blocked = status?.required !== false && status?.enforced !== false &&
    (failed || !status?.ready || status.recovery !== 'connected')
  useEffect(() => {
    const enabled = active && window.platform === 'win32' && !!window.electronAPI && !!getToken()
    setWindows(enabled)
    if (!enabled) return
    void check()
    const refresh = () => { if (!document.hidden) void check() }
    const unsubscribe = window.electronAPI.onWindowsRecovery?.(refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      pending.current = null
      unsubscribe?.()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
      setOpened(false)
      setStatus(null)
      setFailed(false)
      setMessage('')
    }
  }, [check, active])
  useEffect(() => {
    if (!windows || !active) return
    const timer = setInterval(() => { if (!document.hidden) void check() }, failed ? 15000 : blocked ? 5000 : 45000)
    return () => clearInterval(timer)
  }, [active, windows, check, failed, blocked])

  if (!active || windows === false) return inline ? null : children
  if (!inline && windows === null) return <div role="status" aria-label="Checking desktop setup" />
  if (inline && !status?.required && !failed) return null

  const button = 'rounded-xl border border-default-300 px-3 py-2 text-sm font-semibold disabled:opacity-50'
  const content = <>
    <div className={inline ? '' : 'min-h-0 overflow-y-auto px-4 pt-4 sm:px-6 sm:pt-6'}>
      {!inline && <header>
        <h2 className="text-xl font-semibold">Set up Talio for Windows</h2>
        <p role="status" className="mt-1 text-sm text-default-600">
          {failed ? 'Can’t verify your desktop. Check your connection and retry.' :
            !status ? 'Checking your desktop…' : 'Finish setup to continue. Talio will check again automatically.'}
        </p>
      </header>}
      {status?.required && <div className={inline ? 'mt-4 border-t border-default-200 pt-4' : 'pt-5'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Talio Watchdog</h3>
          {status.ready && !failed && <span className="text-sm text-success">Connected</span>}
        </div>
        {status.ready ? <p className="my-3 text-sm text-default-600">Watchdog reconnects when you sign in to Windows and open Talio.</p> :
          <div className="my-3 space-y-3 text-sm leading-5 text-default-600">
            {status.upgrade && <p className="font-semibold text-warning-700">Before updating, choose Stop and exit in the Watchdog tray menu.</p>}
            {status.paired && !status.upgrade ?
              <p>Waiting for your saved connection. Open Talio Watchdog from Start if it isn’t running. Only copy a new code if Watchdog asks for one.</p> :
              <p>Install Watchdog 1.1. Paste the setup code into Watchdog and choose Connect.</p>}
            <p>This unsigned helper starts at Windows sign-in. It reports Talio’s status and can reopen it after an unexpected exit. Stop it from the tray anytime.</p>
            {!status.desktop && <p role="status">Waiting for Talio Desktop to come online…</p>}
            <div className="flex flex-wrap gap-2 text-foreground">
              <a className={button} download href={status.download}>Download setup</a>
              <button type="button" className={button} disabled={busy || !status.desktop} onClick={() => check(true)}>Copy setup code</button>
            </div>
            {message && <p role="status">{message}</p>}
          </div>}
      </div>}
    </div>
    <footer className={inline ? 'mt-3' : 'sticky bottom-0 flex max-h-[52dvh] shrink-0 flex-wrap items-center justify-between gap-3 overflow-y-auto border-t border-default-200 bg-content1 px-4 py-3 sm:px-6'}>
      {!inline && status?.required && <WindowsRecoveryStep recovery={status.recovery} onCheck={() => check()} />}
      {!inline && <button type="button" className="text-sm font-medium text-default-600" onClick={signOut}>Sign out</button>}
      <button type="button" className={button} disabled={busy} onClick={() => check()}>
        {busy ? 'Checking…' : failed ? 'Retry' : 'Check again'}
      </button>
    </footer>
  </>
  if (inline) return <section aria-label="Talio Watchdog">{content}</section>
  return <>
    {opened && children}
    {blocked && <SetupDialog>{content}</SetupDialog>}
  </>
}
