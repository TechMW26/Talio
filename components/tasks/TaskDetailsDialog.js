'use client'

import { useId, useRef, useLayoutEffect } from 'react'
import {
  HiOutlineCalendarDays, HiOutlineCheck, HiOutlineClipboardDocumentList, HiOutlineClock,
  HiOutlineFlag, HiOutlinePencilSquare, HiOutlineTrash, HiOutlineXMark,
} from 'react-icons/hi2'
import { DialogSurface, Heading2, NativeButton } from '@/components/ui/fernly/native'
import { DEFAULT_TASK_STATUSES } from '@/lib/taskStatusConfig'
import styles from './TaskDetailsDialog.module.css'

// Keep the illustration tied to the board key, even when stages are renamed.
function StageArt({ stage }) {
  const wash = { fill: 'currentColor', fillOpacity: 0.14 }
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 40 36" width="40" height="36"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {stage === 'todo' ? <>
      <rect {...wash} x="9" y="6" width="22" height="26" rx="4" />
      <rect x="15" y="3" width="10" height="6" rx="2.5" fill="var(--color-bg-card)" />
      <path d="M14 16h1m5 0h6m-12 6h1m5 0h6" />
    </> : stage === 'in-progress' ? <>
      <circle {...wash} cx="20" cy="18" r="14" strokeOpacity=".3" />
      <path d="M20 4a14 14 0 0 1 9.9 23.9" strokeWidth="3.2" />
      <path d="m17 12 9 6-9 6z" fill="currentColor" />
    </> : stage === 'review' ? <>
      <rect {...wash} x="7" y="4" width="21" height="26" rx="4" />
      <path d="M12 11h11m-11 5h6m-6 5h3" />
      <circle cx="26" cy="22" r="7.5" fill="var(--color-bg-card)" />
      <path d="m23 22 2 2 4-4m2.5 7.5 5 5" strokeWidth="2.2" />
    </> : stage === 'completed' ? <>
      <path {...wash} d="M9 7c6-3 12 3 22 0v15c-10 3-16-3-22 0z" />
      <path d="M9 5v26m-4 0h8m3-17 3 3 5-5M34 2v4m-2-2h4m-7 24v4m-2-2h4" />
    </> : <>
      <path {...wash} d="m20 4 15 8-15 8-15-8z" />
      <path d="m5 18 15 8 15-8M5 24l15 8 15-8" />
    </>}
  </svg>
}

function TaskStagePicker({ task, statuses, canMove, canComplete, isHead, busy, onChange, formatDate }) {
  const active = statuses.find(s => s.key === task.status)
  const current = active || DEFAULT_TASK_STATUSES.find(s => s.key === task.status)
  const label = current?.label || task.status?.replaceAll('-', ' ') || 'No status'
  const completed = task.status === 'completed'
  const milestones = task.subtasks?.length > 0
  const editable = canMove && !completed && !milestones
  return <div className={styles.status}>
    <div className={styles.statusLine}>
      <span>{editable ? 'Update status' : 'Status'}</span>
      {(!editable || !active) && <strong className={styles.badge} data-tone={current?.color}>{label}</strong>}
      {completed && task.completedAt && <span>{formatDate(task.completedAt)}</span>}
      {milestones && !completed && <span>Managed by milestones</span>}
      {busy && <span role="status">Updating…</span>}
    </div>
    {editable && <div className={styles.stages} role="group" aria-label="Task status" aria-busy={busy}>
      {statuses.map(stage => {
        const selected = stage.key === task.status
        // These actions resolve to a different stage on the server. Offer the
        // actual destination instead of silently completing a task via Review.
        const unavailable = stage.key === 'review' && isHead ? 'Project heads complete tasks directly'
          : stage.key === 'completed' && !canComplete ? 'Submit for review to request completion' : ''
        return <NativeButton key={stage.key} type="button" className={styles.stage} data-shape="card"
          data-tone={stage.color} aria-pressed={selected}
          disabled={busy || selected || Boolean(unavailable)}
          title={selected ? 'Current status' : unavailable || undefined}
          onClick={() => onChange(stage.key)}>
          <StageArt stage={stage.key} />
          <span>{stage.label}</span>
          {selected && <span className={styles.tick} aria-hidden="true"><HiOutlineCheck /></span>}
        </NativeButton>
      })}
    </div>}
    {editable && !canComplete && <p className={styles.hint}>Completion requires approval from a project lead.</p>}
  </div>
}

function TaskFacts({ task, formatDate }) {
  const author = [task.createdBy?.firstName, task.createdBy?.lastName].filter(Boolean).join(' ')
  const hours = Number(task.estimatedHours)
  const estimate = [hours >= 8 && Math.floor(hours / 8) + 'd', hours % 8 > 0 && hours % 8 + 'h'].filter(Boolean).join(' ')
  const overdue = task.status !== 'completed' && task.dueDate && new Date(task.dueDate) < new Date().setHours(0, 0, 0, 0)
  return <>
    <div className={styles.facts}>
      {task.priority && <span data-priority={task.priority}><HiOutlineFlag aria-hidden="true" />{task.priority} priority</span>}
      <span data-overdue={Boolean(overdue)}><HiOutlineCalendarDays aria-hidden="true" />
        {task.dueDate ? (overdue ? 'Overdue · ' : 'Due ') + formatDate(task.dueDate) : 'No due date'}
      </span>
      {hours > 0 && <span><HiOutlineClock aria-hidden="true" />{estimate} estimated</span>}
    </div>
    {task.description && <p className={styles.description}>{task.description}</p>}
    {(author || task.createdAt) && <p className={styles.byline}>
      Created{author && ' by ' + author}{task.createdAt && ' on ' + formatDate(task.createdAt)}
    </p>}
  </>
}

// The confirmation has its own portal. Keep keyboard focus on the topmost
// surface and return it to the initiating control on cancel.
export function TaskDialogSurface({ onClose, children, ...props }) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const previous = document.activeElement
    dialog.current?.focus()
    return () => previous?.focus?.({ preventScroll: true })
  }, [])

  function handleKeys(event) {
    if (event.key === 'Escape') onClose?.()
    if (event.key !== 'Tab') return
    const controls = event.currentTarget.querySelectorAll('button:enabled, a[href], input:enabled, textarea:enabled, select:enabled, [tabindex="0"]')
    const first = controls[0], last = controls[controls.length - 1]
    if (event.shiftKey && (event.target === first || event.target === dialog.current)) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && event.target === last) {
      event.preventDefault()
      first?.focus()
    }
  }

  return <DialogSurface ref={dialog} role="dialog" aria-modal="true" onKeyDown={handleKeys} tabIndex={-1} {...props}>
    {children}
  </DialogSurface>
}

export default function TaskDetailsDialog({
  task, statuses, isHead, canComplete, canMove, busy, onEdit, onClose, onChange, onDelete, formatDate, children,
}) {
  const titleId = useId()
  return <div data-mira-task={task._id} className="modal-overlay">
    <TaskDialogSurface className={styles.dialog + ' animate-modal-enter'} onClose={onClose} aria-labelledby={titleId}>
      <header className={styles.toolbar}>
        <span><HiOutlineClipboardDocumentList aria-hidden="true" />Task details</span>
        {onEdit && <NativeButton type="button" disabled={busy} onClick={onEdit} className={styles.edit} aria-label="Edit task">
          <HiOutlinePencilSquare aria-hidden="true" />Edit
        </NativeButton>}
        <NativeButton type="button" onClick={onClose} className={styles.close} aria-label="Close task details">
          <HiOutlineXMark aria-hidden="true" />
        </NativeButton>
      </header>
      <div className={styles.body} tabIndex={0}>
        <Heading2 id={titleId} className={styles.title}>{task.title}</Heading2>
        <TaskStagePicker {...{ task, statuses, canMove, canComplete, isHead, busy, onChange, formatDate }} />
        <TaskFacts task={task} formatDate={formatDate} />
        {children}
      </div>
      {onDelete && <footer className={styles.footer}>
        <NativeButton type="button" disabled={busy} className={styles.remove} onClick={onDelete} aria-haspopup="dialog">
          <HiOutlineTrash aria-hidden="true" />{isHead ? 'Delete task' : 'Request deletion'}
        </NativeButton>
      </footer>}
    </TaskDialogSurface>
  </div>
}
