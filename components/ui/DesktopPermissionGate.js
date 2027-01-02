'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { readTalioDevicePermissions, requestTalioDevicePermission } from '@/lib/talioDevicePermissions'

export const REQUIRED_DESKTOP_PERMISSIONS = ['camera', 'microphone', 'screenRecording']
const labels = { camera: 'Camera — video meetings', microphone: 'Microphone — meetings and voice', screenRecording: 'Screen capture — work activity and screen assistance' }
export const hasRequiredDesktopPermissions = value => REQUIRED_DESKTOP_PERMISSIONS.every(key => value?.[key] === 'granted')
const recoveryLabel = 'Crash recovery — keeps Talio open'
// Talio for Windows with the bundled Watchdog asks for crash recovery once, here.
const recoverySupported = () => window.electronAPI?.bundledWatchdog === true &&
  typeof window.electronAPI.getWindowsRecovery === 'function' && typeof window.electronAPI.requestWindowsRecovery === 'function'
async function readRecovery() {
  let timer
  try {
    const status = await Promise.race([
      window.electronAPI.getWindowsRecovery(),
      new Promise(resolve => { timer = setTimeout(resolve, 4000) }),
    ])
    // Consent is what this step needs. Connection is checked by the Watchdog setup.
    return status?.recovery ? (status.recovery === 'disabled' ? 'disabled' : 'granted') : null
  } catch { return null } finally { clearTimeout(timer) }
}

export default function DesktopPermissionGate({ children }) {
  const pathname = usePathname()
  const [desktop, setDesktop] = useState(null)
  const [permissions, setPermissions] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState(null)
  const [withRecovery, setWithRecovery] = useState(false)
  const verified = useRef({})
  const running = useRef(false)
  const retry = useRef(null)
  const unknown = useRef(0)
  const active = pathname?.startsWith('/dashboard')
  async function check(kind) {
    if (running.current || !window.electronAPI?.miraPermissions) return
    running.current = true; setBusy(true); setError('')
    try {
      if (kind === 'recovery') {
        const result = await window.electronAPI.requestWindowsRecovery()
        if (result?.allowed === false) setError('Crash recovery is required. Choose Allow to continue.')
      }
      const needsRecovery = recoverySupported()
      setWithRecovery(needsRecovery)
      if (needsRecovery) {
        let value = await readRecovery()
        // Talio may still be signing in. Ask again shortly; never block the
        // dashboard for long on a status Talio cannot report.
        clearTimeout(retry.current)
        unknown.current = value ? 0 : unknown.current + 1
        if (!value && unknown.current > 8) value = 'unknown'
        else if (!value) retry.current = setTimeout(() => check(), 1500)
        setRecovery(value)
      }
      let native = await window.electronAPI.miraPermissions()
      if (!native.success) throw new Error('Unable to check required device permissions. Retry to continue.')
      if (kind === 'recovery') { /* handled above */ } else if (kind === 'screenRecording' || (['camera', 'microphone'].includes(kind) && native.permissions.platform === 'darwin')) {
        native = await window.electronAPI.miraPermissions(kind)
        if (!native.success) throw new Error('The permission request failed. Please retry.')
        if (native.message) setError(native.message)
      } else if (kind) {
        delete verified.current[kind]
        await requestTalioDevicePermission(kind)
        verified.current[kind] = true
      }
      const runtime = await readTalioDevicePermissions()
      const merged = { ...native.permissions }
      for (const key of ['camera', 'microphone']) {
        // OS denial wins over browser permission status.
        if (['denied', 'restricted', 'not-determined'].includes(merged[key])) continue
        if (runtime[key] === 'denied') { merged[key] = 'denied'; delete verified.current[key] }
        else if (merged[key] !== 'granted') merged[key] = verified.current[key] ? 'granted' : runtime[key] === 'granted' ? 'runtime' : runtime[key]
      }
      setPermissions(merged)
    } catch (err) {
      if (kind) setPermissions(previous => ({ ...previous, [kind]: 'denied' }))
      setError(err.message || 'Permission check failed. Please retry.')
    } finally { running.current = false; setBusy(false) }
  }
  useEffect(() => {
    const enabled = Boolean(window.electronAPI?.miraPermissions)
    setDesktop(enabled)
    if (!enabled || !active) return
    check()
    const refresh = () => { if (document.visibilityState === 'visible') check() }
    window.addEventListener('focus', refresh)
    const timer = setInterval(refresh, 10000)
    return () => { window.removeEventListener('focus', refresh); clearInterval(timer); clearTimeout(retry.current) }
  }, [active])
  const recoveryReady = !withRecovery || recovery === 'granted' || recovery === 'unknown'
  if (!active || desktop === false) return children
  if (desktop && hasRequiredDesktopPermissions(permissions) && recoveryReady) return children
  // Unknown is not denied: do not flash the setup dialog during the first check.
  if ((!permissions || (withRecovery && !recovery)) && !error) return <div role="status" aria-label="Checking device access" className="min-h-32" />
  return <main className="fixed inset-0 z-[100200] overflow-y-auto bg-background text-foreground flex items-center justify-center p-6" aria-label="Required desktop permissions">
    <section className="w-full max-w-lg rounded-2xl border border-default-200 bg-content1 p-6 shadow-xl">
      <h1 className="text-xl font-semibold">Set up Talio permissions</h1>
      <p className="mt-2 text-sm text-default-500">These permissions are required to use the desktop app. You only need to allow them once; Talio remembers them after restarts and updates. Location is not required for setup; attendance features may request it when needed.</p>
      <ul className="my-5 space-y-4">{REQUIRED_DESKTOP_PERMISSIONS.map(key => <li key={key} className="flex items-center justify-between gap-4 text-sm">
        <span>{labels[key]}<span className="block text-xs text-default-500">{permissions?.[key] === 'granted' ? 'Allowed' : permissions?.[key] || 'Checking…'}</span></span>
        {permissions?.[key] !== 'granted' && <div className="flex shrink-0 flex-col gap-1">
          <button disabled={busy || !desktop} onClick={() => check(key)} className="rounded-lg bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">Allow</button>
          <button disabled={busy || !desktop} onClick={async () => { try { const result = await window.electronAPI.miraPermissions(`${key}:settings`); if (result.message) setError(result.message) } catch { setError('Could not open system settings.') } }} className="text-xs text-default-500">Open settings</button>
        </div>}
      </li>)}
      {withRecovery && <li className="flex items-center justify-between gap-4 text-sm">
        <span>{recoveryLabel}<span className="block text-xs text-default-500">{recovery === 'granted' ? 'Allowed' : recovery === 'disabled' ? 'Not allowed yet' : 'Checking…'}</span></span>
        {recovery !== 'granted' && <button disabled={busy || recovery !== 'disabled'} onClick={() => check('recovery')} className="shrink-0 rounded-lg bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">Allow</button>}
      </li>}</ul>
      {permissions?.platform === 'darwin' && <p className="text-xs text-default-500">macOS may require System Settings and a restart for screen recording or previously denied access. No screen image or recording is saved by these setup checks.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      <button disabled={busy} onClick={() => check()} className="mt-4 text-sm font-medium">{busy ? 'Checking…' : 'Recheck access'}</button>
    </section>
  </main>
}
