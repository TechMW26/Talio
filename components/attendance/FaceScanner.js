'use client'

import { useEffect, useRef, useState } from 'react'
import { FaCamera, FaPause, FaRedo } from 'react-icons/fa'
import { detect, guidance, HOLD, SIDE, track } from '@/lib/faceClock/vision'
import { enrollmentStep } from '@/lib/faceClock/enrollment'
import { digestFrame, faceRequest, loadDetector, position } from '@/lib/client/faceClock'
import { drawClockInScan, portraitTransform } from './drawClockInScan'
import styles from './faceClock.module.css'

// The wireframe is a visual cue fitted to YuNet's five measured landmarks.
// It isn't used for identity or presented as a depth measurement.
function drawMesh(ctx, { x, y, w, h, points }) {
  const ring = Array.from({ length: 18 }, (_, i) => {
    const a = i * Math.PI / 9
    return [x + w * (0.5 + 0.49 * Math.cos(a)), y + h * (0.49 + 0.51 * Math.sin(a))]
  })
  const inner = ring.map(([u,v]) => [(u + points[2][0]) / 2, (v + points[2][1]) / 2])
  ctx.strokeStyle = 'rgba(130,255,225,.55)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ring.forEach((p, i) => {
    const next = (i + 1) % ring.length
    ctx.moveTo(...p)
    for (const q of [ring[next], inner[i], p, inner[next], inner[i], points[2]]) ctx.lineTo(...q)
  })
  ctx.stroke()
  ctx.fillStyle = '#b3ffea'
  for (const p of [...points, ...ring, ...inner]) {
    ctx.beginPath()
    ctx.arc(...p, 2.4, 0, Math.PI * 2)
    ctx.fill()
  }
}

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

export default function FaceScanner({ slug, type, improve, onResult, onBusy }) {
  const enrolling = !slug
  const portrait = enrolling || type === 'clock-in'
  const video = useRef(null), overlay = useRef(null)
  const feed = useRef(null)
  const [turn, setTurn] = useState(0)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const callbacks = useRef({})
  const mustStepAway = useRef(false)
  callbacks.current = { onResult, onBusy }

  useEffect(() => {
    if (!running) return
    const camera = video.current, mesh = overlay.current.getContext('2d')
    const preview = feed.current
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const capture = () => canvas.toDataURL('image/jpeg', 0.86).split(',')[1]
    const controller = new AbortController()
    const { signal } = controller
    let stream, timer, current, scan, clearSince, pending = false
    const fail = err => {
      if (signal.aborted) return
      setError(err.name === 'NotAllowedError' ? 'Allow camera access, then retry.' : err.message || 'Scanner unavailable.')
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
      const digest = await digestFrame(state.first)
      if (state !== scan || signal.aborted) return
      const challenge = await faceRequest({ action: 'begin', type, digest }, slug, signal)
      if (state !== scan || signal.aborted) return
      Object.assign(state, challenge, { started: performance.now() })
    }
    function collectFrames(face, now) {
      if (portrait) drawClockInScan(mesh, face)
      else drawMesh(mesh, face)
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
      const direction = elapsed >= 950 ? scan.turn || 0 : 0
      if (portrait) setTurn(direction)
      const prompt = direction ? (direction > 0 ? 'Turn slightly right →' : '← Turn slightly left') : 'Look at the camera'
      setMessage(prompt + ' · ' + Math.max(1, Math.ceil((HOLD - elapsed) / 1000)) + 's')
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
      setMessage('Preparing scanner…')
      const { model, ort } = await loadDetector()
      let gps = slug ? await position() : null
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
          if (portrait) preview.style.transform = ''
          if (faces.length) clearSince = null
          else clearSince ??= now
          if (clearSince && now - clearSince > 800) mustStepAway.current = false
          setMessage('Recorded · Step out of the frame')
        } else {
          const next = track(current, faces, now)
          if (!next || next.start !== current?.start) cancel()
          current = next
          if (portrait) preview.style.transform = portraitTransform(current?.face)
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
                located = Date.now()
              }
              const result = await faceRequest(slug ? { action: 'finish', id: scan.id, frames, ...gps }
                : { action: 'enroll', consent: true, improve, frames }, slug, signal)
              if (signal.aborted) return
              cancel()
              pending = false
              mustStepAway.current = true
              clearSince = null
              setBusy(false)
              callbacks.current.onBusy?.(false)
              callbacks.current.onResult(result)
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
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', hide)
      stream?.getTracks().forEach(t => t.stop())
      camera.srcObject = null
      preview.style.transform = ''
      mesh.clearRect(0,0,SIDE,SIDE)
      setTurn(0)
      setProgress(0)
      setBusy(false)
    }
  }, [running, type, slug, improve, portrait, enrolling])

  const phase = !running ? (error ? 'error' : 'idle') : busy ? 'verifying' : progress ? 'scanning' : 'ready'
  const step = Math.min(3, Math.floor(progress * 3) + 1)
  const title = enrolling ? (running ? 'Step ' + step + ' of 3' : 'Face setup') : running && progress ? 'Scanning face' : 'Face clock'
  return <div className={styles.scanner} data-portrait={portrait ? phase : undefined} data-enroll={enrolling || undefined}>
    <div className={portrait ? styles.lens : undefined}>
      <div className={portrait ? styles.feed : undefined} ref={feed}>
        <video ref={video} muted playsInline aria-label="Mirrored face preview" />
        <canvas ref={overlay} width={SIDE} height={SIDE} aria-hidden="true" />
      </div>
    </div>
    {portrait ? <>
      <div className={styles.ring} data-turn={turn} aria-hidden="true" style={{ '--filled': progress * 360 + 'deg' }}>
        <DotRing /><DotRing />
      </div>
      <div className={styles.scanTitle}>{busy ? 'Verifying face' : title}</div>
    </> : <div className={styles.guide} aria-hidden="true" />}
    {running ? <>
      <button type="button" className={styles.pause} disabled={busy} onClick={() => setRunning(false)}><FaPause /> Pause</button>
      <div className={styles.prompt} role="status">{message}{enrolling && <span aria-hidden="true"> · {Math.floor(progress * 100)}%</span>}</div>
      {!portrait && <div className={styles.progress} style={{ width: progress * 100 + '%' }} />}
    </> : <div className={styles.start}>
      {enrolling && !error ? <PortraitGuide /> :
        <div role="status">{error || (portrait ? 'Keep your face in the circle for 3 seconds.' : 'Keep your face inside the guide for 3 seconds.')}</div>}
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
