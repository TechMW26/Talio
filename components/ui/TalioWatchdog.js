'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { getToken } from '@/utils/userHelper'

async function requestStatus(action, token) {
  const response = await fetch('/api/attendance/watchdog', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  })
  if (!response.ok) throw new Error('Watchdog check unavailable')
  return response.json()
}

export default function TalioWatchdog({ inline = false }) {
  const path = usePathname()
  const [status, setStatus] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState(inline)
  const mounted = useRef(false)
  const pending = useRef(false)
  const enabled = inline || (path?.startsWith('/dashboard') && path !== '/dashboard/app-info')
  const check = useCallback(async (pair = false) => {
    const token = getToken()
    if (!token || pending.current) return
    pending.current = true
    setBusy(true)
    try {
      const { code, ...next } = await requestStatus(pair ? 'pair' : 'status', token)
      if (!mounted.current || getToken() !== token) return
      setStatus(next)
      setFailed(false)
      if (next.ready) setMessage('')
      if (code) {
        try {
          await navigator.clipboard.writeText(code)
          setMessage('Code copied. Paste it in Watchdog and select Connect within five minutes.')
        } catch { setMessage('Allow clipboard access and try copying again.') }
      }
    } catch {
      if (mounted.current) setFailed(true)
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }, [])
  useEffect(() => {
    if (!enabled || window.platform !== 'win32' || !window.electronAPI) return
    mounted.current = true
    const refresh = () => { if (!document.hidden) void check() }
    refresh()
    const timer = setInterval(refresh, 45000)
    window.addEventListener('focus', refresh)
    return () => {
      mounted.current = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      setStatus(null)
      setMessage('')
    }
  }, [check, enabled])
  if (!enabled || (!status?.required && !(inline && failed)) || (!inline && status?.ready)) return null
  const button = 'rounded-xl border border-default-300 px-3 py-2 text-xs font-semibold disabled:opacity-50'
  return (
    <section aria-label="Talio Watchdog" className={inline ? 'mt-4 border-t border-default-200 pt-4' :
      'fixed bottom-5 right-4 z-[9990] max-h-[75vh] w-[min(390px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-default-300 bg-content1 p-4 shadow-xl'}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Talio Watchdog</h3>
        {status?.ready && !failed ? <span className="text-sm text-success">Connected</span> :
          !inline && <button type="button" aria-expanded={expanded} className={button} onClick={() => setExpanded(!expanded)}>{expanded ? 'Minimise' : 'Set up'}</button>}
      </div>
      <p className="mt-2 text-sm" role="status">
        {failed ? 'Couldn’t verify Watchdog. Check your connection and retry.' :
          status?.ready ? 'Your Windows desktop is ready for clock-in.' :
          !status?.desktop ? 'Waiting for Talio Desktop. Stay signed in and check again.' :
          status?.enforced ? 'Connect Watchdog before clocking in on Windows.' : 'Connect this Windows desktop to Watchdog.'}
      </p>
      {expanded && <>
        {!status?.ready && status?.download && <>
          <p className="my-3 text-xs leading-5 text-default-500">
            Install the unsigned Windows helper, or open Talio Watchdog from Start. It reports Talio’s status and can reopen it after an unexpected exit. Stop it from the tray anytime.
          </p>
          <div className="flex flex-wrap gap-2">
            <a className={button} download href={status.download}>Download setup</a>
            <button type="button" className="rounded-xl bg-foreground px-3 py-2 text-xs font-semibold text-background disabled:opacity-50"
              disabled={busy || !status.desktop} onClick={() => check(true)}>Copy setup code</button>
          </div>
          <p className="mt-2 text-xs" aria-live="polite">{message}</p>
        </>}
        <button type="button" className="mt-2 text-sm font-medium underline underline-offset-4" disabled={busy}
          onClick={() => check()}>{busy ? 'Checking…' : failed ? 'Retry' : 'Check again'}</button>
      </>}
    </section>
  )
}
