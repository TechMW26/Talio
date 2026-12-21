'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  findDesktopUpdate, isUpdatePaused, pauseDesktopUpdate,
  startDesktopUpdate, subscribeToDesktopUpdates,
} from '@/lib/platform/desktopUpdates'
import LinuxDownloads from './LinuxDownloads'
import styles from './DesktopUpdateCoordinator.module.css'

const CHECK_INTERVAL = 5 * 60 * 1000
const COUNTDOWN = 15

function busy() {
  return document.hidden || !document.hasFocus() || navigator.onLine === false ||
    /^\/dashboard\/(meetings\/room|whiteboard)(\/|$)/.test(location.pathname) ||
    Boolean(document.querySelector('[data-meeting-pip], [data-meeting-fullscreen], [data-meeting-camera-preview], [aria-modal="true"]')) ||
    document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')
}

export default function DesktopUpdateCoordinator() {
  const [offer, setOffer] = useState(null)
  const showing = useRef(false)
  const dismiss = useCallback(() => {
    showing.current = false
    setOffer(null)
  }, [])

  useEffect(() => {
    const api = window.electronAPI
    if (!api?.getAppInfo || window.top !== window || location.origin !== 'https://app.talio.in') return

    let disposed = false
    let checking = false
    let lastCheck = 0
    let info
    let request
    const edits = new Set()
    const trackEdit = event => {
      const field = event.target
      if (field.matches?.('textarea, input, [contenteditable="true"]')) edits.add(field)
    }
    const hasDraft = () => {
      for (const field of edits) {
        if (!field.isConnected || !(field.value ?? field.textContent)?.trim()) edits.delete(field)
      }
      return edits.size > 0
    }

    async function check(force = false) {
      if (disposed || checking || showing.current || busy() || hasDraft()) return
      if (!force && Date.now() - lastCheck < 60_000) return
      checking = true
      lastCheck = Date.now()
      request = new AbortController()
      const timeout = setTimeout(() => request.abort(), 12_000)
      try {
        info ??= await api.getAppInfo()
        if (disposed || !info?.isPackaged || !['darwin', 'win32', 'linux'].includes(info.platform)) return
        const version = await findDesktopUpdate(info, request.signal)
        if (disposed || !version || isUpdatePaused(version) || busy() || hasDraft()) return
        showing.current = true
        setOffer({ version, info, api })
      } catch {
        // A failed background check should never block the app. Retry on reconnect or next poll.
      } finally {
        checking = false
        clearTimeout(timeout)
      }
    }

    const resume = () => check()
    const reconnect = () => check(true)
    const unsubscribe = subscribeToDesktopUpdates(api, event => {
      if (event?.status === 'available') check(true)
    })
    const startup = setTimeout(resume, 3000)
    const interval = setInterval(resume, CHECK_INTERVAL)
    window.addEventListener('focus', resume)
    window.addEventListener('online', reconnect)
    document.addEventListener('visibilitychange', resume)
    document.addEventListener('input', trackEdit, true)
    return () => {
      disposed = true
      request?.abort()
      unsubscribe()
      clearTimeout(startup)
      clearInterval(interval)
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', reconnect)
      document.removeEventListener('visibilitychange', resume)
      document.removeEventListener('input', trackEdit, true)
    }
  }, [])

  return offer ? <UpdatePrompt {...offer} dismiss={dismiss} /> : null
}

function UpdatePrompt({ api, info, version, dismiss }) {
  const dialog = useRef(null)
  const starting = useRef(false)
  const [seconds, setSeconds] = useState(COUNTDOWN)
  const [status, setStatus] = useState('ready')
  const manual = info.platform === 'linux' || !api.startUpdate

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  const start = useCallback(async (automatic = false) => {
    if (starting.current || manual) return
    if (busy() || (automatic && isUpdatePaused(version))) return dismiss()
    starting.current = true
    setStatus('starting')
    try {
      await startDesktopUpdate(api, info.version, version, automatic)
      // Success replaces this document with the bundled progress page.
    } catch {
      starting.current = false
      setStatus('error')
    }
  }, [api, info.version, version, dismiss, manual])

  useEffect(() => {
    if (status === 'starting') {
      // Old IPC handlers can acknowledge the request even when loadFile fails.
      const timeout = setTimeout(() => {
        starting.current = false
        setStatus('error')
      }, 12_000)
      return () => clearTimeout(timeout)
    }
    if (manual || status !== 'ready') return
    let remaining = COUNTDOWN
    const timer = setInterval(() => {
      if (busy()) return dismiss()
      setSeconds(--remaining)
      if (remaining <= 0) start(true)
    }, 1000)
    return () => clearInterval(timer)
  }, [dismiss, manual, start, status])

  function later() {
    if (starting.current) return
    pauseDesktopUpdate(version)
    dismiss()
  }

  return (
    <dialog ref={dialog} className={styles.prompt} aria-labelledby="desktop-update-title"
      onCancel={event => { event.preventDefault(); later() }}>
      <p className={styles.label}>Talio Desktop</p>
      <h2 id="desktop-update-title">Update to {version}</h2>
      {manual ? (
        <>
          <p>Choose the installer for your system to finish updating Talio.</p>
          {info.platform === 'linux'
            ? <LinuxDownloads version={version} arch={info.arch} />
            : <a href="https://github.com/TechMW26/Talio/releases/latest" target="_blank" rel="noopener noreferrer">View available builds</a>}
        </>
      ) : status === 'error' ? (
        <p role="alert">Talio couldn’t open the updater. Try again or update later from App Info.</p>
      ) : status === 'starting' ? (
        <p role="status">Opening the updater…</p>
      ) : (
        <>
          <p>Updating in {seconds} seconds. Talio will restart after installation. Choose Later to save your work first.</p>
          <progress value={COUNTDOWN - seconds} max={COUNTDOWN} aria-label="Time before update" />
        </>
      )}
      <div className={styles.actions}>
        <button type="button" disabled={status === 'starting'} onClick={later}>Later</button>
        {!manual && <button type="button" disabled={status === 'starting'} onClick={() => start()}>
          {status === 'error' ? 'Try again' : 'Update now'}
        </button>}
      </div>
    </dialog>
  )
}
