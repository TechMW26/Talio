'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isMiraWakeResult, startMiraLocalRecognition, storeMiraVoiceProfile } from '@/lib/miraWakeWord'
import { getCurrentUser } from '@/utils/userHelper'
import { publishMiraWakeState } from '@/lib/miraWakeState'

const RESUME_GUARD_MS = 1200
const DUPLICATE_GUARD_MS = 6000

// No enrollment or voice recordings are required.
export default function MiraWakeSetup({ onWake, onStream, suspended = false }) {
  const [visible, setVisible] = useState(false)
  const [status, setStatus] = useState('off')
  const [error, setError] = useState('')
  const wanted = useRef(false)
  const engine = useRef(null)
  const controller = useRef(null)
  const resumeAfter = useRef(0)
  const wasSuspended = useRef(suspended)
  const confirmation = useRef(null)
  const wake = useRef(onWake)
  const setupVisible = useRef(visible)
  const startRef = useRef(null)
  setupVisible.current = visible
  wake.current = onWake
  useEffect(() => {
    const openSettings = () => setVisible(true)
    window.addEventListener('mira:voice-settings', openSettings)
    return () => window.removeEventListener('mira:voice-settings', openSettings)
  }, [])
  useEffect(() => {
    const audio = new Audio('/sounds/mira-wake-confirmation.mp3')
    audio.preload = 'auto'
    confirmation.current = audio
    return () => { audio.pause(); confirmation.current = null }
  }, [])
  const owner = () => {
    const user = getCurrentUser()
    if (!user?._id && !user?.id && !user?.userId) throw new Error('Sign in before setting up local voice.')
    return `${user.tenantId || user.companyId || 'account'}:${user._id || user.id || user.userId}`
  }
  useEffect(() => {
    let account = ''
    try { account = owner() } catch { /* Signed-out state has no reminder. */ }
    publishMiraWakeState({ status: suspended ? 'suspended' : status, owner: account, enable: () => startRef.current?.() })
  }, [status, suspended])
  useEffect(() => () => publishMiraWakeState({ status: 'unknown', owner: '', enable: null }), [])
  useEffect(() => {
    let cancelled = false
    const check = async () => {
      try {
        if (cancelled) return
        if (localStorage.getItem(`mira-wake-enabled:${owner()}`) !== 'false') {
          wanted.current = true
          if (!suspended) start()
          return
        }
      } catch { /* Optional enrollment must never block the dashboard. */ }
    }
    check()
    return () => { cancelled = true }
  }, [])
  const stop = (disable = true) => {
    if (disable) {
      wanted.current = false
      try { localStorage.setItem(`mira-wake-enabled:${owner()}`, 'false') } catch { /* Storage may be unavailable. */ }
    }
    controller.current?.abort()
    controller.current = null
    engine.current?.stop()
    engine.current = null
    onStream(null)
    setStatus('off')
  }
  useEffect(() => () => { controller.current?.abort(); engine.current?.stop() }, [])
  useEffect(() => {
    if (suspended) { stop(false); setVisible(false) }
    else {
      // A new listener cannot replay the previous recognizer's result. Only
      // guard against the audible tail of Mira's own reply on resume.
      if (wasSuspended.current) resumeAfter.current = Date.now() + RESUME_GUARD_MS
      if (wanted.current) start()
    }
    wasSuspended.current = suspended
  }, [suspended])
  const start = async () => {
    if (suspended || (controller.current && !controller.current.signal.aborted)) return
    setError('')
    const abort = new AbortController()
    try {
      owner()
      wanted.current = true
      try { localStorage.setItem(`mira-wake-enabled:${owner()}`, 'true') } catch { /* Keep this session enabled. */ }
      setStatus('loading')
      controller.current = abort
      let lastWake = -Infinity
      const activate = () => {
        const now = Date.now()
        if (abort.signal.aborted || setupVisible.current || now < resumeAfter.current || now - lastWake < DUPLICATE_GUARD_MS) return
        lastWake = now
        try {
          const audio = confirmation.current
          if (audio) { audio.currentTime = 0; audio.play()?.catch(() => {}) }
        } catch { /* Confirmation must not block activation. */ }
        // Background wake must not restore/focus the full desktop application.
        wake.current({ background: document.visibilityState === 'hidden' || !document.hasFocus() })
      }
      const local = await startMiraLocalRecognition({
        wakeOnly: true,
        signal: abort.signal,
        onError: err => { if (!abort.signal.aborted) { stop(false); setError(err.message); setVisible(true) } },
        onResult: result => {
          if (isMiraWakeResult(result)) activate()
        },
      })
      if (abort.signal.aborted) { local.stop(); return }
      engine.current = local
      onStream(local.stream)
      setStatus('listening')
      setupVisible.current = false
      setVisible(false)
    } catch (err) {
      // A late permission denial from a stopped engine must not tear down
      // its replacement or reopen setup while a call owns the microphone.
      if (abort.signal.aborted || err.name === 'AbortError') return
      stop(false); setError(err.message); setVisible(true)
    }
  }
  startRef.current = start
  return <>
    {status === 'off' && !suspended && <button className="px-4 py-2 text-xs text-default-600 text-left" onClick={() => setVisible(true)}>Enable MIRA wake word</button>}
    {visible && createPortal(<div className="fixed inset-0 z-[100010] flex items-center justify-center bg-black/70 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="mira-wake-title" className="w-full max-w-md rounded-2xl bg-content1 text-foreground border border-default-200 p-6 space-y-4">
        <h2 id="mira-wake-title" className="text-lg font-semibold">MIRA wake word</h2>
        <p className="text-sm text-default-600">Say “Mira” clearly on its own to open voice chat. High-confidence detection helps avoid accidental activation. Wake listening pauses while Mira is open or working. Stop turns it off on this device until you enable it again.</p>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {status === 'loading' && <p role="status">Preparing local voice…</p>}
        <div className="flex gap-3 text-sm">
          {status === 'off' && <button disabled={suspended} onClick={start} className="rounded-xl bg-primary text-primary-foreground px-4 py-2">Enable</button>}
          <button onClick={() => { if (status === 'loading') stop(); setVisible(false) }}>{status === 'listening' ? 'Done' : 'Later'}</button>
        </div>
        <details className="text-xs text-default-500"><summary>Privacy & settings</summary>
          <p className="mt-2">Wake audio stays on this device (40 MB model download). No new voice samples are saved. Other voices may activate MIRA. During a live call, microphone audio is sent to the voice service for transcription and spoken replies. Talio data and actions use your account permissions. Location is shared with MIRA only when already permitted on this device. Listening resumes after voice chat and is attempted on reload. Your browser may require another click; closed or suspended apps cannot keep listening.</p>
          <div className="mt-3 flex gap-4"><button onClick={stop}>Stop listening</button><button onClick={async () => { try { await storeMiraVoiceProfile(owner(), null); setError('') } catch (err) { setError(err.message) } }}>Delete old voice checks</button></div>
        </details>
      </section>
    </div>, document.body)}
  </>
}
