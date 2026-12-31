'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { getToken, handleSessionExpired } from '@/utils/userHelper'
import { WindowsRecoveryStep } from './WindowsRecovery'

async function requestStatus(token) {
  const response = await fetch('/api/attendance/watchdog', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'status' }),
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
  if (!api?.getWindowsRecovery) return { recovery: 'unsupported' }
  let timeout
  try {
    const result = await Promise.race([
      api.getWindowsRecovery(),
      new Promise(resolve => { timeout = setTimeout(resolve, 4000) }),
    ])
    return result || { recovery: 'unavailable' }
  } catch { return { recovery: 'unavailable' } }
  finally { clearTimeout(timeout) }
}

export default function TalioWatchdog({ inline = false, children }) {
  const path = usePathname()
  const active = inline || path?.startsWith('/dashboard')
  const [windows, setWindows] = useState(null)
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [opened, setOpened] = useState(false)
  const pending = useRef(null)

  const check = useCallback(async () => {
    const token = getToken()
    if (!token || pending.current) return
    const request = {}
    pending.current = request
    const current = () => pending.current === request && getToken() === token
    setBusy(true)
    try {
      const [server, native] = await Promise.all([
        requestStatus(token), recoveryStatus(),
      ])
      if (!current()) return
      const { recovery, watchdog } = native
      const bundled = window.electronAPI?.bundledWatchdog === true
      const ready = server.ready && (!bundled || watchdog === 'running' || watchdog === 'legacy')
      setStatus({ ...server, bundled, watchdog, ready, recovery })
      setFailed(false)
      if (!server.required || !server.enforced || (ready && recovery === 'connected')) setOpened(true)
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
        <p className="my-3 text-sm leading-5 text-default-600">
          {status.ready ? 'Watchdog reconnects automatically when Talio starts.' :
            !status.bundled ? 'Update Talio for Windows to get Watchdog with the app.' :
            status.watchdog === 'connecting' ? 'Connecting Watchdog… Check your network if this takes longer than usual.' :
            'Watchdog is included with Talio. It reports whether Talio is running and can reopen it after an unexpected exit.'}
        </p>
        {!status.desktop && <p role="status" className="mb-3 text-sm">Waiting for Talio Desktop to come online…</p>}
      </div>}
    </div>
    <footer className={inline ? 'mt-3' : 'sticky bottom-0 flex max-h-[52dvh] shrink-0 flex-wrap items-center justify-between gap-3 overflow-y-auto border-t border-default-200 bg-content1 px-4 py-3 sm:px-6'}>
      {status?.required && (!status.ready || status.recovery !== 'connected') &&
        <WindowsRecoveryStep recovery={status.recovery} bundled={status.bundled} onCheck={check} />}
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
