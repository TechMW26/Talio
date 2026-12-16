'use client'

import { useLayoutEffect, useId, useRef, useState } from 'react'
import { requestMiraDraft } from '@/lib/client/miraWriting'
import styles from './MiraWriting.module.css'

export default function MiraDraftDialog({ scope, label, config, value, maxLength, onApply, onDismiss }) {
  const dialog = useRef(null)
  const draftInput = useRef(null)
  const guidance = useRef(null)
  const request = useRef(null)
  const heading = useId()
  const [original] = useState(value)
  const [initialTopic] = useState(config?.topic)
  const [instructions, setInstructions] = useState('')
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const topic = typeof initialTopic === 'string' ? initialTopic.trim().slice(0, 500) : ''
  const changed = value !== original || config?.topic !== initialTopic
  const limit = Number(maxLength) > 0 ? Number(maxLength) : null
  const tooLong = limit && draft?.length > limit
  const hasDraft = draft !== null
  const expanding = config?.type === 'idea' && topic && !instructions.trim()

  // Close before React removes the dialog so the browser returns keyboard
  // focus to the exact button that opened it, including inside an outer modal.
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => {
      request.current?.abort()
      element.close()
    }
  }, [])

  useLayoutEffect(() => {
    if (busy) return
    if (error) guidance.current?.focus()
    else if (hasDraft) draftInput.current?.focus()
  }, [busy, error, hasDraft])

  async function generate() {
    if (request.current || changed) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await requestMiraDraft({ scope, config, label, topic, original, instructions, limit }, controller.signal)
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
    <label className={styles.prompt}>
      {original.trim() ? 'How should Mira improve this text?' : 'What should Mira include?'}
      <textarea ref={guidance} rows={3} maxLength={1200} value={instructions} disabled={busy}
        onChange={event => setInstructions(event.target.value)}
        placeholder={expanding ? 'Leave blank to expand your idea.' : original.trim() ? 'Leave blank to polish the existing wording.' : topic ? 'Optional details, tone or length…' : 'Add a few key points…'} />
    </label>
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
        disabled={busy || changed || !(instructions.trim() || original.trim() || topic)}>
        {busy ? 'Writing…' : hasDraft || error ? 'Try again' : expanding ? 'Expand idea' : original.trim() ? 'Rewrite' : 'Create draft'}
      </button>
      {draft !== null && <button type="button" data-primary="true" onClick={() => onApply(draft.trim())}
        disabled={busy || changed || !draft.trim() || tooLong}>Use draft</button>}
    </div>
  </dialog>
}
