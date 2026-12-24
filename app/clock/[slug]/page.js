'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { FaMapMarkerAlt, FaArrowRight, FaCheckCircle, FaSignInAlt, FaSignOutAlt } from 'react-icons/fa'
import { faceRequest } from '@/lib/client/faceClock'
import FaceScanner from '@/components/attendance/FaceScanner'
import styles from '@/components/attendance/faceClock.module.css'

const time = (value, timeZone) => value ? new Date(value).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—'
const actions = [['Clock in', 'checkIn', FaSignInAlt], ['Clock out', 'checkOut', FaSignOutAlt]]

export default function OrganisationClock() {
  const { slug } = useParams()
  const [device, setDevice] = useState(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [gps, setGps] = useState(null)
  const [notice, setNotice] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [now, setNow] = useState(null)
  const clock = receipt?.clock
  const timeZone = clock?.timezone || device?.timezone
  useEffect(() => {
    const controller = new AbortController()
    setDevice(null)
    setGps(null)
    setNotice('')
    setReceipt(null)
    setBusy(true)
    setError('')
    faceRequest({ action: 'status' }, slug, controller.signal)
      .then(result => { if (!controller.signal.aborted) setDevice(result) })
      .catch(e => { if (e.status !== 401 && !controller.signal.aborted) setError(e.message) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    setNow(new Date())
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [slug])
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
    try { setDevice(await faceRequest({ action: 'pair', code }, slug)) }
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
      {!device ? <form className={styles.pair} onSubmit={pair}>
        <div className={styles.eyebrow}>Device setup</div>
        <h1>Pair this clock</h1>
        <p>On your admin device, open Settings → Face Clock. Create a one-time code for this screen.</p>
        <label htmlFor="code">Pairing code</label>
        <input id="code" name="code" autoComplete="off" required maxLength={16} minLength={16} placeholder="16 characters" />
        <button disabled={busy}>{busy ? 'Connecting…' : 'Pair device'} <FaArrowRight /></button>
        {error && <p role="alert">{error}</p>}
      </form> : <div className={styles.grid}>
        <div className={styles.preview}>
          <FaceScanner key={slug} slug={slug} type="auto" onPosition={setGps} onResult={setReceipt}
            onNotice={message => { setReceipt(null); setNotice(message) }}
            onExpired={() => { setReceipt(null); setDevice(null); setGps(null); setError('Pair this clock again to continue.') }} />
        </div>
        <section className={styles.details}>
          <div className={styles.timeBlock}>
            <div className={styles.eyebrow}>{timeZone || 'Local time'}</div>
            <h1>{time(now, timeZone)}</h1>
          </div>
          <div className={styles.instructions} role="status" data-notice={!!notice || undefined}>
            {notice ? <p>{notice}</p> : receipt ? <>
              <strong><FaCheckCircle /> {receipt.type === 'clock-in' ? 'Clocked in' : 'Clocked out'} successfully</strong>
              <p>All done. Please step away from the camera.</p>
            </> : <>
              <strong>Face the camera</strong>
              <p>Follow the arrow for 3 seconds. Your first scan clocks you in. Scan again when you leave to clock out.</p>
            </>}
          </div>
          <dl>
            {actions.map(([label, field, Icon]) => <div key={field}><dt><Icon />{label}</dt><dd>{time(receipt?.[field], timeZone)}</dd></div>)}
            {clock && <div className={styles.row}><dt>Shift</dt><dd>{clock.company} · {clock.start} – {clock.end}</dd></div>}
            <div className={styles.row}><dt><FaMapMarkerAlt /> Location</dt><dd>{clock?.site || (location ? location.latitude.toFixed(4) + ', ' + location.longitude.toFixed(4) : 'Locating…')}</dd></div>
          </dl>
          <p>For enrolled team members. Talio matches three frames without saving photos. You can also use Attendance in the app.</p>
        </section>
      </div>}
    </div>
  </main>
}
