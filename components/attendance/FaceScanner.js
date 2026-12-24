'use client'

import { useEffect, useRef, useState } from 'react'
import { FaCamera, FaPause, FaRedo } from 'react-icons/fa'
import { detect, guidance, HOLD, SIDE, track } from '@/lib/faceClock/vision'
import { enrollmentStep } from '@/lib/faceClock/enrollment'
import { digestFrame, faceRequest, loadDetector, position } from '@/lib/client/faceClock'
import { drawClockInScan, portraitTransform } from './drawClockInScan'
import styles from './faceClock.module.css'

function DotRing() {
  return <svg viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeLinecap="round"
    strokeDasharray="0.01 0.99" strokeWidth="1.55" aria-hidden="true">
    {[84, 87, 90, 93, 96].map((r, i) => <circle key={r} cx="100" cy="100" r={r}
      pathLength="108" opacity={1 - i * 0.14} />)}
  </svg>
}

function PortraitGuide() {
  return <svg className={styles.portraitGuide} viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M24 8H14a6 6 0 0 0-6 6v10M76 8h10a6 6 0 0 1 6 6v10M8 76v10a6 6 0 0 0 6 6h10M92 76v10a6 6 0 0 1-6 6H76" />
    <path opacity=".72" d="M50 18c-15 0-20 10-19 24s9 24 19 24 18-10 19-24-4-24-19-24ZM20 82q30-25 60 0" />
    <path d="M8 50Q50 37 92 50" strokeWidth="2.6" />
  </svg>
}

function EarlyClockOut({ details, decide }) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    const hide = () => { if (document.hidden) decide(false) }
    node.showModal()
    hide()
    document.addEventListener('visibilitychange', hide)
    const timeout = setTimeout(() => decide(false), 25000)
    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', hide)
      node.close()
    }
  }, [decide])
  const format = new Intl.DateTimeFormat('en-IN', { timeZone: details.timezone, hour: 'numeric', minute: '2-digit', hour12: true })
  const time = value => format.format(new Date(value))
  const minutes = details.workedMinutes
  return <dialog className={styles.earlyExit} ref={dialog} aria-labelledby="early-title"
    onCancel={event => { event.preventDefault(); decide(false) }}>
    <p>{details.name}</p>
    <h2 id="early-title">Clock out early?</h2>
    <dl>
      <div><dt>Time worked</dt><dd>{Math.floor(minutes / 60)}h {minutes % 60}m</dd></div>
      <div><dt>Clock in</dt><dd>{time(details.checkIn)}</dd></div>
      <div><dt>Clock out</dt><dd>{time(details.checkOut)}</dd></div>
      <div><dt>Shift ends</dt><dd>{time(details.scheduledEnd)}</dd></div>
    </dl>
    <footer>
      <button type="button" onClick={() => decide(false)}>Cancel</button>
      <button type="button" onClick={() => decide(true)}>Accept</button>
    </footer>
  </dialog>
}

export default function FaceScanner({ slug, type, improve, onResult, onBusy, onPosition, onExpired, onNotice }) {
  const enrolling = !slug
  const video = useRef(null), overlay = useRef(null)
  const feed = useRef(null)
  const [turn, setTurn] = useState(0)
  const [running, setRunning] = useState(!enrolling)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(null), 1500)
    return () => clearTimeout(timer)
  }, [feedback])
  const callbacks = useRef({})
  const mustStepAway = useRef(false)
  callbacks.current = { onResult, onBusy, onPosition, onExpired, onNotice }

  useEffect(() => {
    if (enrolling) return
    const resume = () => { if (!document.hidden && !error) setRunning(true) }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [enrolling, error])

  useEffect(() => {
    if (!running) return
    if (document.hidden) { setRunning(false); return }
    const camera = video.current, mesh = overlay.current.getContext('2d')
    const preview = feed.current
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const capture = () => canvas.toDataURL('image/jpeg', 0.86).split(',')[1]
    const controller = new AbortController()
    const { signal } = controller
    const session = enrolling ? localStorage.getItem('token') : null
    let stream, timer, current, scan, clearSince, wakeLock, pending = false
    const fail = err => {
      if (signal.aborted) return
      if (slug) setFeedback({ ok: false })
      if (slug && err.status === 401) { callbacks.current.onExpired?.(); return }
      const hint = { NotAllowedError: 'Allow camera access, then retry.', NotFoundError: 'No camera found. Try a device with a camera.', NotReadableError: 'Close other apps using the camera, then retry.' }
      setError(hint[err.name] || err.message || 'Scanner unavailable.')
      setRunning(false)
      callbacks.current.onBusy?.(false)
    }
    const cancel = () => {
      current = null
      scan = null
      setTurn(0)
      setProgress(0)
    }
    const hide = () => {
      if (document.hidden && !pending) setRunning(false)
    }
    document.addEventListener('visibilitychange', hide)
    async function begin(state) {
      callbacks.current.onNotice?.('')
      const digest = await digestFrame(state.first)
      if (state !== scan || signal.aborted) return
      const challenge = await faceRequest({ action: 'begin', type, digest }, slug, signal)
      if (state !== scan || signal.aborted) return
      Object.assign(state, challenge, { started: performance.now() })
    }
    function collectFrames(face, now) {
      drawClockInScan(mesh, face)
      if (enrolling) {
        scan ??= { frames: [] }
        const step = enrollmentStep(scan, face, now, capture)
        setTurn(step.turn)
        setProgress(step.progress)
        setMessage(step.prompt)
        return scan.frames.length === 3 ? scan.frames : null
      }
      if (!scan) {
        const state = { first: capture(), started: null }
        scan = state
        begin(state).catch(e => { if (state === scan) fail(e) })
      }
      const elapsed = scan.started == null ? 0 : now - scan.started
      setProgress(Math.min(1, elapsed / HOLD))
      setMessage('Hold still · ' + Math.max(1, Math.ceil((HOLD - elapsed) / 1000)) + 's')
      if (elapsed >= 1300 && !scan.middle) scan.middle = capture()
      return elapsed >= HOLD ? [scan.first, scan.middle, capture()] : null
    }
    async function start() {
      setError('')
      setMessage('Starting camera…')
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open this page over HTTPS in a browser with camera support.')
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      if (signal.aborted) { stream.getTracks().forEach(t => t.stop()); return }
      camera.srcObject = stream
      await camera.play()
      if (signal.aborted) return
      if (slug && navigator.wakeLock?.request) {
        navigator.wakeLock.request('screen').then(lock => {
          if (signal.aborted) return lock.release()
          wakeLock = lock
        }).catch(() => {}) // Some browsers or power saving modes do not allow a wake lock.
      }
      setMessage('Preparing scanner…')
      const [{ model, ort }, initialPosition] = await Promise.all([loadDetector(), slug ? position() : null])
      if (signal.aborted) return
      let gps = initialPosition
      callbacks.current.onPosition?.(gps)
      let located = Date.now()
      async function tick() {
        if (signal.aborted) return
        if (document.hidden || !stream.active || camera.readyState < 2) throw new Error('Camera paused. Restart to continue.')
        const size = Math.min(camera.videoWidth, camera.videoHeight)
        ctx.drawImage(camera, (camera.videoWidth-size)/2, (camera.videoHeight-size)/2, size, size, 0, 0, SIDE, SIDE)
        const faces = await detect(ort, model, ctx.getImageData(0,0,SIDE,SIDE).data, 4)
        if (signal.aborted) return
        const now = performance.now()
        mesh.clearRect(0,0,SIDE,SIDE)
        if (mustStepAway.current) {
          preview.style.transform = ''
          if (faces.length) clearSince = null
          else clearSince ??= now
          if (clearSince && now - clearSince > 800) mustStepAway.current = false
          setMessage('Step out of the frame')
        } else {
          const next = track(current, faces, now)
          if (!next || next.start !== current?.start) cancel()
          current = next
          preview.style.transform = portraitTransform(current?.face)
          if (!current) setMessage(guidance(faces))
          else {
            const frames = collectFrames(current.face, now)
            if (frames) {
              pending = true
              setBusy(true)
              callbacks.current.onBusy?.(true)
              setMessage('Verifying…')
              if (slug && Date.now() - located > 30000) {
                gps = await position()
                if (signal.aborted) return
                callbacks.current.onPosition?.(gps)
                located = Date.now()
              }
              if (enrolling && session !== localStorage.getItem('token')) throw new Error('Account changed. Start setup again.')
              let result
              try {
                result = await faceRequest(slug ? { action: 'finish', id: scan.id, frames, ...gps }
                  : { action: 'enroll', consent: true, improve, frames }, slug, signal)
                if (slug && result.confirmation && !signal.aborted) {
                  const details = result.confirmation
                  result = null
                  const accepted = await new Promise(resolve => {
                    const abort = () => resolve(false)
                    signal.addEventListener('abort', abort, { once: true })
                    setConfirmation({ details, decide: choice => {
                      signal.removeEventListener('abort', abort)
                      resolve(choice)
                    } })
                  })
                  if (signal.aborted) return
                  setConfirmation(null)
                  result = await faceRequest({ action: accepted ? 'confirm' : 'cancel', token: details.token }, slug, signal)
                }
              } catch (err) {
                if (!slug || err.status === 401 || signal.aborted) throw err
                // Never replay a finish request. Require a fresh approach for the next scan.
                callbacks.current.onNotice?.(err.status ? err.message : 'Connection lost. Check attendance before scanning again.')
              }
              if (signal.aborted) return
              cancel()
              pending = false
              mustStepAway.current = true
              clearSince = null
              setBusy(false)
              callbacks.current.onBusy?.(false)
              if (!result?.cancelled) {
                if (slug) setFeedback({ ok: Boolean(result) })
                if (result) callbacks.current.onResult(result)
              }
              if (!slug || document.hidden) { setRunning(false); return }
            }
          }
        }
        timer = setTimeout(() => tick().catch(fail), 65)
      }
      await tick()
    }
    start().catch(fail)
    return () => {
      controller.abort()
      setConfirmation(null)
      clearTimeout(timer)
      wakeLock?.release().catch(() => {})
      document.removeEventListener('visibilitychange', hide)
      stream?.getTracks().forEach(t => t.stop())
      camera.srcObject = null
      preview.style.transform = ''
      mesh.clearRect(0,0,SIDE,SIDE)
      setTurn(0)
      setProgress(0)
      setBusy(false)
    }
  }, [running, type, slug, improve, enrolling])

  const phase = !running ? (error ? 'error' : 'idle') : busy ? 'verifying' : progress ? 'scanning' : 'ready'
  const step = Math.min(3, Math.floor(progress * 3) + 1)
  const title = enrolling ? (running ? 'Step ' + step + ' of 3' : 'Face setup') : running && progress ? 'Scanning face' : 'Face clock'
  return <div className={styles.scanner} data-portrait={phase} data-enroll={enrolling || undefined}>
    {confirmation && <EarlyClockOut {...confirmation} />}
    <div className={styles.lens}>
      <div className={styles.feed} ref={feed}>
        <video ref={video} muted playsInline aria-label="Mirrored face preview" />
        <canvas ref={overlay} width={SIDE} height={SIDE} aria-hidden="true" />
      </div>
      {feedback && <div className={styles.feedback} data-ok={feedback.ok} role="img" aria-label={feedback.ok ? 'Recorded' : 'Not confirmed'}>
        <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round">
          <path d={feedback.ok ? 'M16 52 39 75 85 26' : 'M22 22 78 78 M78 22 22 78'} />
        </svg>
      </div>}
    </div>
    <div className={styles.ring} data-turn={turn} aria-hidden="true" style={{ '--filled': progress * 360 + 'deg' }}>
      <DotRing /><DotRing />
    </div>
    <div className={styles.scanTitle}>{busy ? 'Verifying face' : title}</div>
    {running ? <>
      {enrolling && <button type="button" className={styles.pause} disabled={busy} onClick={() => setRunning(false)}><FaPause /> Pause</button>}
      <div className={styles.prompt} role="status">{message}{enrolling && <span aria-hidden="true"> · {Math.floor(progress * 100)}%</span>}</div>
    </> : !feedback && <div className={styles.start}>
      {enrolling && !error ? <PortraitGuide /> :
        <div role="status">{error || 'Keep your face in the circle for 3 seconds.'}</div>}
      <button type="button" onClick={() => { setRunning(true) }}>{error ? <FaRedo /> : <FaCamera />}{error ? 'Retry' : enrolling ? 'Scan my face' : 'Start camera'}</button>
    </div>}
    {enrolling && <ol className={styles.poseSteps} aria-label="Face registration angles">
      {['Front', 'Left', 'Right'].map((label, i) => <li key={label}
        aria-current={step === i + 1 && !busy ? 'step' : undefined} data-done={progress * 3 >= i + 1}>
        <span>{progress * 3 >= i + 1 ? '✓' : i + 1}</span>{label}
      </li>)}
    </ol>}
  </div>
}
