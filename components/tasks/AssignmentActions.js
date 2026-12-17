'use client'

import { useState } from 'react'
import { HiOutlineCheck, HiOutlineXMark } from 'react-icons/hi2'
import styles from './KanbanBoard.module.css'

// Personal feeds include the viewer's status. Project feeds have one row per assignee.
export function viewerAssignment(task, employeeId) {
  const mine = employeeId && task.assignees?.find(({ user }) =>
    String(user?._id || user || '') === String(employeeId)
  )
  return mine?.assignmentStatus ?? task.userAssignmentStatus ?? task.assignmentStatus
}

export default function AssignmentActions({ task, onRespond, busy, disabled }) {
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const cancel = () => { setRejecting(false); setReason('') }

  return (
    <div className={styles.assignment} role="group" aria-label={`Respond to ${task.title}`}
      aria-busy={busy} onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        if (event.key === 'Escape' && rejecting && !busy) { event.stopPropagation(); cancel() }
      }}>
      {rejecting && (
        <textarea autoFocus rows={2} maxLength={2000} value={reason} disabled={busy}
          aria-label="Reason for rejection" placeholder="Why are you declining?"
          onChange={event => setReason(event.target.value)} />
      )}
      {rejecting ? (
        <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
      ) : (
        <button type="button" className={styles.accept} disabled={disabled}
          onClick={() => onRespond(task, { action: 'accept' })}>
          <HiOutlineCheck aria-hidden="true" />{busy ? 'Accepting…' : 'Accept'}
        </button>
      )}
      <button type="button" className={styles.reject} disabled={disabled || (rejecting && !reason.trim())}
        onClick={async () => {
          if (!rejecting) { setRejecting(true); return }
          if (await onRespond(task, { action: 'reject', reason: reason.trim() })) cancel()
        }}>
        {!rejecting && <HiOutlineXMark aria-hidden="true" />}
        {rejecting ? (busy ? 'Rejecting…' : 'Confirm') : 'Reject'}
      </button>
    </div>
  )
}
