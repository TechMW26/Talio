'use client'

import { useEffect, useRef, useState } from 'react'
import { FaCamera, FaPause, FaRedo, FaVolumeUp, FaVolumeMute, FaUsers, FaSun, FaSearchPlus, FaSearchMinus, FaWalking } from 'react-icons/fa'
import { detect, guidance, HOLD, SIDE, track } from '@/lib/faceClock/vision'
import { enrollmentStep, keepsSetupProgress } from '@/lib/faceClock/enrollment'
import { digestFrame, faceRequest, loadDetector, submitClockAction } from '@/lib/client/faceClock'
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

const hints = {
  'Move closer': ['closer', FaSearchPlus],
  'Step back slightly': ['farther', FaSearchMinus],
  'Only one person at a time': ['alone', FaUsers],
  'Face the camera in good light': ['light', FaSun],
  'Step out of the frame': [null, FaWalking],
  'Look straight ahead': ['front', PortraitGuide],
  'Centre your face': ['back', PortraitGuide],
  'Step into the frame': ['back', PortraitGuide],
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

export default function FaceScanner({ slug, type, guide, improve, onResult, onBusy, station, onCameraReady, onExpired, onNotice }) {
  const enrolling = !slug
  const video = useRef(null), overlay = useRef(null)
  const feed = useRef(null)
  const [turn, setTurn] = useState(0)
  const [running, setRunning] = useState(true)
  const [muted, setMuted] = useState(false)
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
  const [hint, HintIcon] = hints[message] || []
  const cue = busy ? 'back' : turn ? (turn < 0 ? 'left' : 'right') : hint
  useEffect(() => {
    if (!guide || muted || document.hidden) return
    if (!running) {
      guide.stop()
      if (error.includes('light')) guide.play('light')
      return
    }
    if (!cue) return
    const timer = setTimeout(() => guide.play(cue), busy ? 0 : turn ? 100 : 450)
    const repeat = !busy && setInterval(() => guide.play(cue), 5500)
    return () => {
      clearTimeout(timer)
      clearInterval(repeat)
      guide.cancelCue()
    }
  }, [guide, muted, cue, busy, turn, running, error])
  const callbacks = useRef({})
  const mustStepAway = useRef(false)
  const restarts = useRef(0)
  const [autoRetry, setAutoRetry] = useState(false)
  callbacks.current = { onResult, onBusy, station, onCameraReady, onExpired, onNotice }

  useEffect(() => {
    if (enrolling) return
    const resume = () => { if (!document.hidden && (!error || autoRetry)) setRunning(true) }
    const timer = autoRetry && !running ? setTimeout(resume, 2000 * restarts.current) : null
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', resume)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [enrolling, error, autoRetry, running])

  useEffect(() => {
    if (!running) return
    if (document.hidden) { setRunning(false); return }
    const camera = video.current, mesh = overlay.current.getContext('2d')
    const preview = feed.current
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const capture = () => {
      const jpeg = quality => canvas.toDataURL('image/jpeg', quality).split(',')[1]
      const frame = jpeg(0.9)
      return frame.length > 350000 ? jpeg(0.75) : frame
    }
    const controller = new AbortController()
    const { signal } = controller
    const session = enrolling ? localStorage.getItem('token') : null
    let stream, timer, watchdog, current, scan, clearSince, wakeLock, pending = false
    let lastFrame, lastFreshAt, starting = false, retryAt = 0, failures = 0
    const stalled = () => Object.assign(new Error('Camera paused. Restart to continue.'), { transient: true })
    const fail = err => {
      if (signal.aborted) return
      clearTimeout(watchdog)
      if (slug) setFeedback({ ok: false })
      if (slug && err.status === 401) { callbacks.current.onExpired?.(); return }
      const recover = slug && (err.transient || err.name === 'NotReadableError') && restarts.current < 3
      if (recover) restarts.current++
      setAutoRetry(Boolean(recover))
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
      if (document.hidden) {
        guide?.stop()
        if (!pending) setRunning(false)
      }
    }
    document.addEventListener('visibilitychange', hide)
    const reconnect = () => { retryAt = 0 }
    window.addEventListener('online', reconnect)
    async function begin(state) {
      callbacks.current.onNotice?.(navigator.onLine === false ? 'Reconnecting…' : '')
      const digest = await digestFrame(state.first)
      if (state !== scan || signal.aborted) return
      const challenge = await faceRequest({ action: 'begin', type, digest }, slug, signal)
      if (state !== scan || signal.aborted) return
      callbacks.current.onNotice?.('')
      failures = 0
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
        if (starting || Date.now() < retryAt) return null
        const state = { first: capture(), started: null }
        scan = state
        starting = true
        begin(state).catch(e => {
          if (state !== scan || signal.aborted) return
          if (!e.transient && e.status !== 429) return fail(e)
          cancel()
          retryAt = Date.now() + (e.status === 429 ? 60000 : Math.min(15000, 1000 * 2 ** failures++))
          callbacks.current.onNotice?.(e.status === 429 ? e.message : 'Reconnecting…')
        }).finally(() => { starting = false })
      }
      const elapsed = scan.started == null ? 0 : now - scan.started
      setProgress(Math.min(1, elapsed / HOLD))
      setMessage('Hold still · ' + Math.max(1, Math.ceil((HOLD - elapsed) / 1000)) + 's')
      if (elapsed < 1300 || (scan.middle && elapsed < HOLD)) return null
      const frame = capture()
      if (frame === scan.first || frame === scan.middle) {
        if (elapsed > HOLD + 1000) throw stalled()
        return null
      }
      if (!scan.middle) { scan.middle = frame; return null }
      return [scan.first, scan.middle, frame]
    }
    async function start() {
      setAutoRetry(false)
      setError('')
      setMessage('Starting camera…')
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open this page over HTTPS in a browser with camera support.')
      const detector = loadDetector()
      detector.catch(() => {}) // Permission can be denied before the model resolves.
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', frameRate: { ideal: 30 }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      if (signal.aborted) { stream.getTracks().forEach(t => t.stop()); return }
      camera.srcObject = stream
      if (slug) watchdog = setTimeout(() => fail(stalled()), 15000)
      await camera.play()
      if (signal.aborted) return
      callbacks.current.onCameraReady?.()
      if (slug && navigator.wakeLock?.request) {
        navigator.wakeLock.request('screen').then(lock => {
          if (signal.aborted) return lock.release()
          wakeLock = lock
        }).catch(() => {}) // Some browsers or power saving modes do not allow a wake lock.
      }
      setMessage('Preparing scanner…')
      const { model, ort } = await detector
      clearTimeout(watchdog)
      if (signal.aborted) return
      const opened = performance.now()
      async function tick() {
        if (signal.aborted) return
        if (document.hidden || !stream.active || camera.readyState < 2) throw stalled()
        const started = performance.now()
        // A timer can run faster than a low-light camera. Never count a
        // repeated video frame as another detection or as a second sample.
        const frame = camera.getVideoPlaybackQuality?.().totalVideoFrames
        if (frame && frame === lastFrame) {
          if (started - lastFreshAt > 2500) throw stalled()
          timer = setTimeout(() => tick().catch(fail), 30)
          return
        }
        lastFrame = frame
        lastFreshAt = started
        if (started - opened > 10000) restarts.current = 0
        const size = Math.min(camera.videoWidth, camera.videoHeight)
        ctx.drawImage(camera, (camera.videoWidth-size)/2, (camera.videoHeight-size)/2, size, size, 0, 0, SIDE, SIDE)
        if (slug) watchdog = setTimeout(() => fail(stalled()), 6000)
        const faces = await detect(ort, model, ctx.getImageData(0,0,SIDE,SIDE).data, 4)
        clearTimeout(watchdog)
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
          // Setup keeps completed angles across a short miss (one face at most).
          // A kiosk hold never carries over.
          const grace = enrolling && keepsSetupProgress(current, faces, now)
          if (!next && grace) {
            if (scan) scan.burst = null
            timer = setTimeout(() => tick().catch(fail), 40)
            return
          }
          if (!next || (next.start !== current?.start && !grace)) cancel()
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
              if (enrolling && session !== localStorage.getItem('token')) throw new Error('Account changed. Start setup again.')
              let result
              const submit = data => submitClockAction(data, slug, signal, scan.id,
                () => callbacks.current.onNotice?.('Checking attendance…'))
              try {
                result = slug ? await submit({ action: 'finish', id: scan.id, frames, station: callbacks.current.station || null })
                  : await faceRequest({ action: 'enroll', consent: true, improve, frames }, slug, signal)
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
                  result = await submit({ action: accepted ? 'confirm' : 'cancel', token: details.token })
                }
                if (slug && !signal.aborted) callbacks.current.onNotice?.('')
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
                if (result && enrolling) guide?.complete()
                if (result) callbacks.current.onResult(result)
              }
              if (!slug || document.hidden) { setRunning(false); return }
            }
          }
        }
        timer = setTimeout(() => tick().catch(fail), Math.max(8, 65 - (performance.now() - started)))
      }
      await tick()
    }
    start().catch(fail)
    return () => {
      controller.abort()
      setConfirmation(null)
      clearTimeout(timer)
      clearTimeout(watchdog)
      wakeLock?.release().catch(() => {})
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('online', reconnect)
      stream?.getTracks().forEach(t => t.stop())
      camera.srcObject = null
      preview.style.transform = ''
      mesh.clearRect(0,0,SIDE,SIDE)
      setTurn(0)
      setProgress(0)
      setBusy(false)
    }
  }, [running, type, slug, improve, enrolling, guide])

  const phase = !running ? (error ? 'error' : 'idle') : busy ? 'verifying' : progress ? 'scanning' : 'ready'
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
    <span className={styles.hiddenText} role="status">{running ? message : error}</span>
    {running ? <>
      {enrolling && <div className={styles.controls}>
        <button type="button" aria-label={muted ? 'Enable voice guide' : 'Mute voice guide'} onClick={() => {
          if (!muted) guide.stop()
          else guide.resume()
          setMuted(!muted)
        }}>{muted ? <FaVolumeMute /> : <FaVolumeUp />}</button>
        <button type="button" aria-label="Pause scan" disabled={busy} onClick={() => setRunning(false)}><FaPause /></button>
      </div>}
      {!feedback && <div className={styles.direction} data-side={turn} aria-hidden="true">
        {busy ? <span className={styles.spinner} /> : turn ? (
          <svg viewBox="0 0 64 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path opacity=".3" d="m10 7 9 9-9 9"/><path opacity=".65" d="m26 7 9 9-9 9"/><path d="m42 7 9 9-9 9"/>
          </svg>
        ) : HintIcon ? <HintIcon /> : null}
      </div>}
    </> : !feedback && <div className={styles.start}>
      {error && <div role="alert">{error}</div>}
      <button type="button" aria-label={error ? 'Retry' : 'Resume scan'} onClick={() => {
        restarts.current = 0
        guide?.resume()
        setRunning(true)
      }}>{error ? <FaRedo /> : <FaCamera />}</button>
    </div>}
  </div>
}
