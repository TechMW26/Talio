'use client'

import { useLayoutEffect, useId, useRef, useState } from 'react'
import { MiraTextarea } from '@/components/ui/MiraWriting'
import styles from './KanbanBoard.module.css'

export default function MilestoneMoveDialog({ task, destination, onClose, onSave }) {
  const dialog = useRef(null)
  const heading = useId()
  const reasonId = useId()
  const [checked, setChecked] = useState([])
  const [skipping, setSkipping] = useState(false)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const open = task.subtasks.filter(row => !row.completed && !row.pendingAcceptance)
  const final = ['review', 'completed'].includes(destination.id)
  const needsConfirmation = task.subtasks.some(row => row.pendingAcceptance) ||
    (checked.length > 0 && task.assignees?.filter(a => a.assignmentStatus === 'accepted').length > 1)
  const ready = skipping ? Boolean(reason.trim()) : final ? checked.length === open.length : !open.length || checked.length > 0

  useLayoutEffect(() => {
    const node = dialog.current
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    return () => node.close?.()
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (saving || !ready) return
    setSaving(true)
    setError('')
    try {
      await onSave({ fromStatus: task.status, updatedAt: task.updatedAt, completedIds: skipping ? [] : checked, skipReason: skipping ? reason.trim() : '' })
      onClose()
    } catch (err) {
      setSaving(false)
      setError(err.message || 'Could not save this move. Try again.')
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!saving) onClose() }}
    onClick={event => { if (!saving && event.target === event.currentTarget) onClose() }}>
    <form onSubmit={submit}>
      <header>
        <p className={styles.destination}>Move to {destination.label}</p>
        <h3 id={heading}>{task.title}</h3>
        <p>{skipping ? 'Milestones will stay unchanged.' : !open.length ? 'No more milestones to mark.' : final ? 'Check all remaining milestones to finish.' : 'Which milestones did you finish?'}</p>
      </header>
      {skipping ? <div className={styles.reason}>
        <label htmlFor={reasonId}>Reason for skipping</label>
        <MiraTextarea id={reasonId} mira="Reason for skipping" autoFocus required maxLength={500} disabled={saving} rows={3} placeholder="e.g. Work started, first draft still in progress" value={reason} onChange={event => setReason(event.target.value)} />
      </div> : <div className={styles.checklist}>
        {task.subtasks.map(row => {
          const locked = row.completed || row.pendingAcceptance
          return <label key={row._id}>
            <input type="checkbox" checked={Boolean(row.completed || checked.includes(row._id))} disabled={saving || Boolean(locked)}
              onChange={event => setChecked(event.target.checked ? [...checked, row._id] : checked.filter(id => id !== row._id))} />
            <span>{row.title}</span>
            {locked && <small>{row.pendingAcceptance ? 'Awaiting confirmation' : 'Done'}</small>}
          </label>
        })}
      </div>}
      {!skipping && needsConfirmation && <p role="status">Teammates must confirm shared milestones.{final && ' The task will stay in progress until then.'}</p>}
      {error && <p className={styles.warning} role="alert">{error}</p>}
      <footer className={styles.actions}>
        {!final && open.length > 0 && <button type="button" disabled={saving} onClick={() => { setSkipping(!skipping); setError('') }}>{skipping ? 'Back to checklist' : 'Skip for now'}</button>}
        <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" disabled={!ready || saving}>{saving ? 'Saving…' : skipping ? 'Skip and move' : 'Save and move'}</button>
      </footer>
    </form>
  </dialog>
}
