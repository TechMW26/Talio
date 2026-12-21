'use client'

import { useId, useRef, useLayoutEffect } from 'react'
import { HiOutlineCheck, HiOutlinePencilSquare, HiOutlineTrash, HiOutlineXMark } from 'react-icons/hi2'
import { DialogSurface, Heading2, NativeButton } from '@/components/ui/fernly/native'
import { DEFAULT_TASK_STATUSES } from '@/lib/taskStatusConfig'
import styles from './TaskDetailsDialog.module.css'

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
      {task.priority && <span data-priority={task.priority}>{task.priority} priority</span>}
      <span data-overdue={Boolean(overdue)}>
        {task.dueDate ? (overdue ? 'Overdue · ' : 'Due ') + formatDate(task.dueDate) : 'No due date'}
      </span>
      {hours > 0 && <span>{estimate} estimated</span>}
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
        <span>Task details</span>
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
