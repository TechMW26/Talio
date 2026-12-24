'use client'

import { useLayoutEffect, useId, useRef, useState } from 'react'
import { requestMiraDraft } from '@/lib/client/miraWriting'
import styles from './MiraWriting.module.css'

export default function MiraDraftDialog({ scope, label, config, value, maxLength, onApply, onDismiss }) {
  const dialog = useRef(null)
  const draftInput = useRef(null)
  const request = useRef(null)
  const heading = useId()
  const [original] = useState(value)
  const [initialTopic] = useState(config?.topic)
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const topic = typeof initialTopic === 'string' ? initialTopic.trim().slice(0, 500) : ''
  const changed = value !== original || config?.topic !== initialTopic
  const limit = Number(maxLength) > 0 ? Number(maxLength) : null
  const tooLong = limit && draft?.length > limit
  const hasDraft = draft !== null
  const [section] = useState(() => window.location.pathname.match(/^\/(?:dashboard|superadmin)\/([a-z-]+)(?:\/|$)/)?.[1]?.replace(/-/g, ' '))

  // Close before React removes the dialog so the browser returns keyboard
  // focus to the exact button that opened it, including inside an outer modal.
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    // Skip the discarded mount during React's strict mode effect replay.
    let disposed = false
    queueMicrotask(() => { if (!disposed) void generate() })
    return () => {
      disposed = true
      request.current?.abort()
      element.close()
    }
  }, [])

  useLayoutEffect(() => {
    if (busy) return
    if (hasDraft) draftInput.current?.focus()
  }, [busy, error, hasDraft])

  async function generate() {
    if (request.current || changed) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await requestMiraDraft({ scope, config, label, topic: topic || [section, label].filter(Boolean).join(': '), original, instructions: '', limit }, controller.signal)
      if (!controller.signal.aborted) setDraft(result)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause.message)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onDismiss() }}
    onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <h3 id={heading}>Write with Mira</h3>
    <p className={styles.context}>{label}{topic ? ` · ${topic}` : ''}</p>
    {busy && <p className={styles.prompt} role="status">Preparing your draft…</p>}
    {draft !== null && <label className={styles.prompt}>
      Review your draft
      <textarea ref={draftInput} rows={6} value={draft} disabled={busy} onChange={event => setDraft(event.target.value)} />
      {limit && <span className={styles.context}>{draft.length} / {limit} characters</span>}
    </label>}
    {changed ? <p role="alert">The field changed. Reopen Mira to use the latest text.</p>
      : tooLong ? <p role="alert">Shorten the draft by {draft.length - limit} characters to use it.</p>
      : error ? <p role="alert">{error}</p> : null}
    <div className={styles.actions}>
      <button type="button" onClick={onDismiss}>Cancel</button>
      <button type="button" data-primary={draft === null} onClick={generate}
        disabled={busy || changed}>
        {busy ? 'Writing…' : error ? 'Try again' : 'Regenerate'}
      </button>
      {draft !== null && <button type="button" data-primary="true" onClick={() => onApply(draft.trim())}
        disabled={busy || changed || !draft.trim() || tooLong}>Use draft</button>}
    </div>
  </dialog>
}
