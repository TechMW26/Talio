'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { FaMapMarkerAlt, FaArrowRight, FaCheckCircle, FaSignInAlt, FaSignOutAlt } from 'react-icons/fa'
import { faceRequest } from '@/lib/client/faceClock'
import { saveClock, forgetClock } from '@/lib/client/clockDirectory'
import useClockRetry from '@/hooks/useClockRetry'
import useStationLocation from '@/hooks/useStationLocation'
import FaceScanner from '@/components/attendance/FaceScanner'
import styles from '@/components/attendance/faceClock.module.css'

const time = (value, timeZone) => value ? new Date(value).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—'
const actions = [['Clock in', 'checkIn', FaSignInAlt], ['Clock out', 'checkOut', FaSignOutAlt]]

export default function OrganisationClock() {
  const { slug } = useParams()
  const [device, setDevice] = useState(null)
  const [busy, setBusy] = useState(true)
  const [disconnected, setDisconnected] = useState(false)
  const [attempt, retry] = useClockRetry(disconnected)
  const [error, setError] = useState('')
  // Android WebView cannot reliably prompt for camera and GPS at the same time.
  const [cameraDevice, setCameraDevice] = useState(null)
  const gps = useStationLocation(slug, cameraDevice === device ? device : null)
  const [notice, setNotice] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [now, setNow] = useState(null)
  const clock = receipt?.clock
  const timeZone = clock?.timezone || device?.timezone
  useEffect(() => {
    const controller = new AbortController()
    setDevice(null)
    setDisconnected(false)
    setNotice('')
    setReceipt(null)
    setBusy(true)
    setError('')
    faceRequest({ action: 'status' }, slug, controller.signal)
      .then(result => { if (!controller.signal.aborted) setDevice(result) })
      .catch(e => {
        if (controller.signal.aborted) return
        if (e.status === 401) forgetClock(slug)
        else setDisconnected(true)
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    setNow(new Date())
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [slug, attempt])
  useEffect(() => {
    if (!receipt && !notice) return
    const timer = setTimeout(() => { setReceipt(null); setNotice('') }, 7000)
    return () => clearTimeout(timer)
  }, [receipt, notice])

  async function pair(event) {
    event.preventDefault()
    const code = event.currentTarget.elements.code.value.trim().toUpperCase()
    setBusy(true)
    setError('')
    try {
      setDevice(await faceRequest({ action: 'pair', code }, slug))
      saveClock(slug)
    }
    catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  const location = receipt?.position || gps
  return <main className={styles.page} data-station={!!device || undefined}>
    <div className={styles.shell}>
      <div className={styles.bar}>
        <div><img src="/favicon.png" width="34" height="34" alt="" />Talio <span>/</span> {device?.company || 'Face clock'}</div>
        <time>{now?.toLocaleDateString('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' })}</time>
      </div>
      {disconnected ? <div role="status" className={styles.pair}>
        <p>Reconnecting to Talio…</p>
        <button type="button" onClick={retry}>Retry now</button>
      </div> : !device && busy ? <p role="status" className={styles.pair}>Checking this device…</p> : !device ? <form className={styles.pair} onSubmit={pair}>
        <Link href="/clock" className={styles.eyebrow}>← Organisations</Link>
        <h1>Pair this clock</h1>
        <p>{slug} · Settings → Face Clock</p>
        <input id="code" name="code" type="password" aria-label="Pairing code" autoComplete="off" required maxLength={16} minLength={16} placeholder="One-time pairing code" />
        <button disabled={busy}>{busy ? 'Connecting…' : 'Pair device'} <FaArrowRight /></button>
        {error && <p role="alert">{error}</p>}
      </form> : <div className={styles.grid}>
        <div className={styles.preview}>
          <FaceScanner key={slug} slug={slug} type="auto" station={gps?.station} onCameraReady={() => setCameraDevice(device)} onResult={setReceipt}
            onNotice={message => { setReceipt(null); setNotice(message) }}
            onExpired={() => { forgetClock(slug); setReceipt(null); setDevice(null); setError('Pair this clock again to continue.') }} />
        </div>
        <section className={styles.details}>
          <div className={styles.timeBlock}>
            <div className={styles.eyebrow}>{timeZone || 'Local time'}</div>
            <h1>{time(now, timeZone)}</h1>
          </div>
          <div className={notice || receipt ? styles.instructions : styles.hiddenText} role="status" data-notice={!!notice || undefined}>
            {notice ? <p>{notice}</p> : receipt ? <>
              <strong><FaCheckCircle /> {receipt.type === 'clock-in' ? 'Clocked in' : 'Clocked out'} successfully</strong>
            </> : <>
              <strong>Scan for 3 seconds</strong>
              <p>First scan in. Next scan out.</p>
            </>}
          </div>
          <dl>
            {actions.map(([label, field, Icon]) => <div key={field}><dt><Icon />{label}</dt><dd>{time(receipt?.[field], timeZone)}</dd></div>)}
            {clock && <div className={styles.row}><dt>Shift</dt><dd>{clock.company} · {clock.start} – {clock.end}</dd></div>}
            <div className={styles.row}><dt><FaMapMarkerAlt /> Location</dt><dd>{clock?.site || (location?.unavailable ? 'Unavailable' :
              location ? location.latitude.toFixed(4) + ', ' + location.longitude.toFixed(4) : 'Locating…')}</dd></div>
          </dl>
          <p>Face matching active · No photos saved</p>
        </section>
      </div>}
    </div>
  </main>
}
