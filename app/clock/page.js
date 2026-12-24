'use client'

import { useEffect, useState } from 'react'
import { FaChevronRight, FaSearch } from 'react-icons/fa'
import { openClock } from '@/lib/client/clockDirectory'
import useClockRetry from '@/hooks/useClockRetry'
import styles from '@/components/attendance/faceClock.module.css'

export default function ClockDirectory() {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(false)
  const [attempt, retry] = useClockRetry(error)
  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    openClock(controller.signal).then(({ path, organisations }) => {
      if (controller.signal.aborted) return
      if (path) window.location.replace(path)
      else setRows(organisations)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [attempt])
  const search = query.trim().toLowerCase()
  const matches = rows?.filter(({ name, slug }) => (name + ' ' + slug).toLowerCase().includes(search))
  return <main className={styles.page}>
    <section className={styles.directory}>
      <div className={styles.bar}><div><img src="/favicon.png" width="30" height="30" alt="" /> Talio <span>/</span> Face clock</div></div>
      {error ? <><p role="alert">Could not connect. Check your network.</p>
        <button onClick={retry}>Retry</button></> :
        !rows ? <p role="status">Checking this device…</p> : <>
          <h1>Find your organisation</h1>
          <label><FaSearch /><input aria-label="Search organisations" type="search" autoComplete="off"
            placeholder="Search organisations" value={query} onChange={event => setQuery(event.target.value)} /></label>
          {matches.map(({ name, slug }) => <a key={slug} href={'/clock/' + slug}>
            <div>{name}<small>{slug}</small></div><FaChevronRight />
          </a>)}
          {!matches.length && <p role="status">No matches. Ask your admin to list the organisation in Settings → Face Clock.</p>}
          <button type="button" className={styles.secondary} onClick={retry}>Refresh list</button>
        </>}
    </section>
  </main>
}
