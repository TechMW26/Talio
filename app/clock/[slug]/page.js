'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { FaMapMarkerAlt, FaArrowRight, FaCheckCircle, FaSignInAlt, FaSignOutAlt } from 'react-icons/fa'
import { faceRequest } from '@/lib/client/faceClock'
import FaceScanner from '@/components/attendance/FaceScanner'
import styles from '@/components/attendance/faceClock.module.css'

const time = (value, timeZone) => value ? new Date(value).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—'
const actions = [['clock-in', 'Clock in', FaSignInAlt, 'checkIn'], ['clock-out', 'Clock out', FaSignOutAlt, 'checkOut']]

export default function OrganisationClock() {
  const { slug } = useParams()
  const [device, setDevice] = useState(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [type, setType] = useState('clock-in')
  const [receipt, setReceipt] = useState(null)
  const [now, setNow] = useState(null)
  const clock = receipt?.clock
  const timeZone = clock?.timezone || device?.timezone
  useEffect(() => {
    const controller = new AbortController()
    setDevice(null)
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
    if (!receipt) return
    const timer = setTimeout(() => setReceipt(null), 7000)
    return () => clearTimeout(timer)
  }, [receipt])

  async function pair(event) {
    event.preventDefault()
    const code = event.currentTarget.elements.code.value.trim().toUpperCase()
    setBusy(true)
    setError('')
    try { setDevice(await faceRequest({ action: 'pair', code }, slug)) }
    catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  return <main className={styles.page}>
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
          <FaceScanner slug={slug} type={type} onBusy={setBusy} onResult={setReceipt} />
        </div>
        <section className={styles.details}>
          <div className={styles.eyebrow}>{timeZone || 'Local time'}</div>
          <h1>{time(now, timeZone)}</h1>
          <div className={styles.modes} aria-label="Attendance action">
            {actions.map(([id, label, Icon]) => <button key={id} disabled={busy} aria-pressed={type === id}
              onClick={() => { setType(id); setReceipt(null) }}><Icon />{label}</button>)}
          </div>
          <div className={styles.instructions} role="status">
            {receipt ? <strong><FaCheckCircle /> {receipt.type === 'clock-in' ? 'Clocked in' : 'Clocked out'} successfully</strong>
              : <p>Stand alone in the frame for 3 seconds. Follow the arrow to {type === 'clock-in' ? 'clock in' : 'clock out'}.</p>}
          </div>
          <dl>
            {clock && <div><dt>Shift</dt><dd>{clock.company}<br />{clock.start} – {clock.end}</dd></div>}
            {actions.map(([id, label, , field]) => <div key={id}><dt>{label}</dt><dd>{time(receipt?.[field], timeZone)}</dd></div>)}
            <div><dt><FaMapMarkerAlt /> Location</dt><dd>{clock?.site && <>{clock.site}<br /></>}{receipt ? receipt.position.latitude.toFixed(4) + ', ' + receipt.position.longitude.toFixed(4) : 'Device GPS'}</dd></div>
          </dl>
          <p>For enrolled team members only. Three temporary frames are sent to Talio for matching. Photos aren’t saved. You can also use attendance in the app.</p>
        </section>
      </div>}
    </div>
  </main>
}
