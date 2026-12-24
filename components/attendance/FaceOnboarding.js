'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { faceRequest } from '@/lib/client/faceClock'
import FaceScanner from './FaceScanner'
import useFaceGuide from './useFaceGuide'
import styles from './faceClock.module.css'

function signOut() {
  const token = localStorage.getItem('token')
  if (token) fetch('/api/auth/logout', {
    method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + token },
  }).catch(() => {})
  for (const key of ['token', 'user', 'userId']) localStorage.removeItem(key)
  window.location.replace('/login')
}

export default function FaceOnboarding({ children }) {
  const [required, setRequired] = useState(null)
  const [consent, setConsent] = useFaceGuide()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(null)

  const refresh = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    try {
      const result = await faceRequest({ action: 'onboarding' }, null, controller.signal)
      if (request.current !== controller) return
      if (typeof result?.required !== 'boolean') throw new Error()
      if (!result.required) setConsent(false)
      setRequired(result.required)
      setError('')
    } catch {
      if (request.current === controller) setError('Could not check face setup. Check your connection and retry.')
    } finally {
      if (request.current === controller) request.current = null
    }
  }, [setConsent])

  useEffect(() => {
    const visible = () => { if (!document.hidden && !request.current) refresh() }
    const switched = event => {
      if (event.key !== 'token' && event.key !== null) return
      setConsent(false)
      setRequired(null)
      setBusy(false)
      if (required === null) refresh()
    }
    if (required === null) refresh()
    const timer = setInterval(visible, required ? 30000 : 300000)
    window.addEventListener('focus', visible)
    window.addEventListener('online', visible)
    window.addEventListener('storage', switched)
    window.addEventListener('talio:face-changed', refresh)
    document.addEventListener('visibilitychange', visible)
    return () => {
      request.current?.abort()
      request.current = null
      clearInterval(timer)
      window.removeEventListener('focus', visible)
      window.removeEventListener('online', visible)
      window.removeEventListener('storage', switched)
      window.removeEventListener('talio:face-changed', refresh)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh, required, setConsent])

  if (required === false) return children
  return <div className={styles.page} data-capture={!!consent || undefined} role="dialog" aria-modal="true" aria-labelledby="face-heading">
    <div className={styles.shell}>
      <div className={styles.bar}>
        <div><img src="/favicon.png" alt="" width="30" height="30" />Talio <span>/</span> Face setup</div>
        <button type="button" className={styles.secondary} disabled={busy} onClick={signOut}>Sign out</button>
      </div>
      <section className={styles.onboarding}>
        <span className={styles.eyebrow}>Face clock</span>
        <h1 id="face-heading">{required ? 'Set up your face' : 'Checking face setup…'}</h1>
        {error && <><p role="alert">{error}</p><button type="button" onClick={refresh}>Retry</button></>}
        {required && (consent ? <>
          <FaceScanner guide={consent} improve={false} onBusy={setBusy} onResult={() => {
            setConsent(false)
            setRequired(null)
          }} />
          <button type="button" className={styles.back} aria-label="Back to instructions" disabled={busy} onClick={() => setConsent(false)}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
        </> : <>
          <p>Your organisation requires face setup to continue. You’ll use this profile to clock in and out.</p>
          <ol>
            <li>Stand alone in even light and allow camera access.</li>
            <li>Face the camera and gently turn both ways. Follow the voice or arrows.</li>
          </ol>
          <p>Talio sends three frames for matching. Photos and video aren’t saved. Encrypted face templates stay on your account until removed in Attendance → Face clock. Removing them will restart setup.</p>
          <button type="button" onClick={() => setConsent(true)}>Agree and continue to camera</button>
        </>)}
        {required && !consent && <p className={styles.support}>No camera? Complete setup on another signed-in device. If you can’t enroll, contact your administrator for help.</p>}
      </section>
    </div>
  </div>
}
