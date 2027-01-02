'use client'

import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { useState, useId, useRef, useEffect, Fragment } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { FaEllipsisH } from 'react-icons/fa'
import { HiOutlineCalendar, HiOutlineChevronDown, HiOutlineFlag, HiOutlineTrash } from 'react-icons/hi2'
import styles from './KanbanBoard.module.css'
import MilestoneMoveDialog from './MilestoneMoveDialog'
import AssignmentActions, { viewerAssignment } from './AssignmentActions'
import useDashboardViewport from '@/hooks/useDashboardViewport'

// Fernly kanban geometry, © 2026 Hasib (OVERSHOOT), adapted for Talio.
// Persistence, confirmations and authorization remain with existing callers.
const DEFAULT_COLUMNS = [
  { id: 'todo', label: 'To Do', color: '#94a3b8' },
  { id: 'in-progress', label: 'In Progress', color: '#60a5fa' },
  { id: 'review', label: 'Review', color: '#a78bfa' },
  { id: 'completed', label: 'Completed', color: '#34d399' },
]
const COLOR_HEX = { gray: '#94a3b8', blue: '#60a5fa', purple: '#a78bfa', green: '#34d399', orange: '#fb923c', red: '#f87171', amber: '#fbbf24', indigo: '#818cf8', pink: '#f472b6', teal: '#2dd4bf' }

export function canMoveTask(task, enabled, employeeId) {
  if (viewerAssignment(task, employeeId) === 'pending') return false
  const pending = task.assignmentStatus === 'pending' || task.assignees?.some(a => a.assignmentStatus === 'pending')
  return Boolean(enabled && !(pending && !task.assignees?.some(a => a.assignmentStatus === 'accepted')))
}
const dateLabel = date => date && !Number.isNaN(new Date(date).getTime()) ? new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null

export default function KanbanBoard({ tasks = [], filterKey, onTaskClick, onStatusChange, showProject = false, enableDragDrop = true, onProjectClick, statusColumns, currentEmployeeId, onRespondAssignment, respondingTo, onDelete }) {
  const COLUMNS = Array.isArray(statusColumns) && statusColumns.length > 0
    ? statusColumns.map(s => ({ id: s.key, label: s.label, color: COLOR_HEX[s.color] || COLOR_HEX.gray }))
    : DEFAULT_COLUMNS
  const [draggedTask, setDraggedTask] = useState(null)
  const [overColumn, setOverColumn] = useState(null)
  const [moveMenu, setMoveMenu] = useState(null)
  const [moveRequest, setMoveRequest] = useState(null)
  const [slot, setSlot] = useState(null)
  const [order, setOrder] = useState([])
  const dragCleanup = useRef(null)
  const suppressClick = useRef(false)
  const boardRef = useRef(null)
  const phone = useDashboardViewport() === 'phone'
  const [lane, setLane] = useState(null)
  const laneNav = useRef(null)
  const swipeStart = useRef(null)
  useEffect(() => () => dragCleanup.current?.(), [])
  const reduced = useReducedMotion()
  const boardId = useId()
  const columnIds = new Set(COLUMNS.map(column => column.id))
  const boardStatus = task => task.status === 'completed-pending-approval' ? 'review' : task.status
  // My Tasks may not have a project's custom column. Keep the invitation
  // reachable in To Do without changing the actual task status.
  const columnFor = task => {
    const status = boardStatus(task)
    if (columnIds.has(status)) return status
    if (viewerAssignment(task, currentEmployeeId) === 'pending' && status !== 'archived') {
      return columnIds.has('todo') ? 'todo' : COLUMNS[0].id
    }
  }
  // Keep the incoming order until a drop changes it. Avoid scanning the entire
  // task list inside each sort comparison while the board is being dragged.
  const grouped = Object.fromEntries(COLUMNS.map(column => [column.id, []]))
  const rank = new Map(order.map((id, index) => [id, index]))
  const other = []
  tasks.forEach((task, index) => {
    const column = columnFor(task)
    if (column != null) grouped[column].push(task)
    else if (showProject && !statusColumns?.length && !task.deletedAt && task.status !== 'archived') other.push(task)
    if (order.length && !rank.has(task._id)) rank.set(task._id, index)
  })
  // The personal feed can include several projects' custom statuses. Show
  // those tasks, but never send a synthetic status to the move endpoint.
  const lanes = other.length ? [...COLUMNS, { id: 'other', label: 'Other', color: COLOR_HEX.gray, readOnly: true }] : COLUMNS
  if (other.length) grouped.other = other
  const first = lanes.find(column => grouped[column.id].length) || lanes[0]
  const active = (lane?.filterKey === filterKey && lanes.find(column => column.id === lane?.id)) || first
  useEffect(() => {
    if (!phone) return
    const nav = laneNav.current
    const button = nav?.querySelector('[aria-pressed="true"]')
    if (button) nav.scrollLeft = button.offsetLeft - (nav.clientWidth - button.offsetWidth) / 2
  }, [phone, active.id])
  const chooseLane = id => {
    setMoveMenu(null)
    setLane({ id, filterKey })
  }
  const finishSwipe = event => {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start || event.touches.length || moveMenu) return
    const end = event.changedTouches[0]
    const dx = end.clientX - start.clientX
    if (Math.abs(dx) < 50 || Math.abs(dx) < 2 * Math.abs(end.clientY - start.clientY)) return
    const next = lanes[lanes.indexOf(active) - Math.sign(dx)]
    if (next) chooseLane(next.id)
  }
  if (order.length) {
    for (const group of Object.values(grouped)) group.sort((a, b) => rank.get(a._id) - rank.get(b._id))
  }
  const startPointerDrag = (event, task) => {
    if (event.button !== 0 || event.pointerType === 'touch' || event.target.closest('button') || !canMoveTask(task, enableDragDrop, currentEmployeeId) || !onStatusChange) return
    const el = event.currentTarget, rect = el.getBoundingClientRect()
    const start = { x: event.clientX, y: event.clientY }
    let ghost, target, timer
    const cursor = document.body.style.cursor
    const cleanup = () => {
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape)
      clearTimeout(timer); ghost?.remove(); document.body.style.cursor = cursor
    }
    const reset = () => { cleanup(); setDraggedTask(null); setOverColumn(null); setSlot(null); dragCleanup.current = null }
    const pointerMove = ev => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return
        ghost = el.cloneNode(true); ghost.classList.add(styles.ghost)
        ghost.removeAttribute('tabindex'); ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true
        Object.assign(ghost.style, { width: `${rect.width}px`, left: `${rect.left}px`, top: `${rect.top}px` })
        document.body.append(ghost); document.body.style.cursor = 'grabbing'
        setMoveMenu(null); setDraggedTask(task); suppressClick.current = true
      }
      ghost.style.transform = `translate(${ev.clientX - start.x}px, ${ev.clientY - start.y}px) rotate(${reduced ? 0 : 2.5}deg) scale(${reduced ? 1 : 1.04})`
      const column = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-kanban-column]')
      if (!column || !boardRef.current?.contains(column)) { target = null; setSlot(null); setOverColumn(null); return }
      const siblings = [...column.querySelectorAll('[data-task-id]')].filter(card => card.dataset.taskId !== task._id)
      const before = siblings.find(card => { const b = card.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2 })
      target = { column: column.dataset.kanbanColumn, before: before?.dataset.taskId || null, height: rect.height }
      setOverColumn(target.column)
      setSlot(previous => previous?.column === target.column && previous?.before === target.before ? previous : target)
    }
    const cancel = () => { reset(); setTimeout(() => { suppressClick.current = false }, 0) }
    const escape = ev => { if (ev.key === 'Escape') cancel() }
    const pointerUp = () => {
      if (!ghost) { reset(); return }
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('pointerup', pointerUp)
      const landing = target && boardRef.current?.querySelector('[data-drop-slot]')
      const destination = landing?.getBoundingClientRect() || rect
      ghost.style.transitionDuration = reduced ? '0s' : '.35s'
      ghost.style.transform = `translate(${destination.left - rect.left}px, ${destination.top - rect.top}px) rotate(0deg) scale(1)`
      const drop = target
      timer = setTimeout(() => {
        reset(); suppressClick.current = false
        if (!drop) return
        const ids = tasks.map(t => t._id).filter(id => id !== task._id)
        const index = drop.before ? ids.indexOf(drop.before) : ids.length
        ids.splice(index < 0 ? ids.length : index, 0, task._id)
        move(task, drop.column, ids)
      }, reduced ? 0 : 350)
    }
    dragCleanup.current?.(); dragCleanup.current = cleanup
    window.addEventListener('pointermove', pointerMove)
    window.addEventListener('pointerup', pointerUp)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape)
  }
  const placeholder = (column, before) => slot?.column === column && slot.before === before
    ? <motion.div key="drop-slot" layout={!reduced} data-drop-slot className={styles.dropSlot} style={{ height: slot.height }} role="status" aria-label="Drop task here">Drop here</motion.div> : null
  const move = (task, status, ids) => {
    setMoveMenu(null); setDraggedTask(null); setOverColumn(null)
    if (!canMoveTask(task, enableDragDrop, currentEmployeeId) || !onStatusChange) return
    const changed = task.status !== status && !(task.status === 'completed-pending-approval' && status === 'review')
    if (changed && task.subtasks?.length) {
      setMoveRequest({ task, destination: COLUMNS.find(column => column.id === status), ids })
      return
    }
    if (ids) setOrder(ids)
    if (changed) onStatusChange(task, status)
  }
  return <>
    {phone && <div className={styles.lanes} ref={laneNav} role="group" aria-label="Task status">
      {lanes.map(column => <button type="button" key={column.id} aria-pressed={column === active}
        onClick={() => chooseLane(column.id)}>{column.label} <span>{grouped[column.id].length}</span></button>)}
    </div>}
    {moveRequest && <MilestoneMoveDialog {...moveRequest} onClose={() => setMoveRequest(null)} onSave={async milestoneMove => {
      await onStatusChange(moveRequest.task, moveRequest.destination.id, milestoneMove)
      if (moveRequest.ids) setOrder(moveRequest.ids)
    }} />}
    <div ref={boardRef} className={styles.board} aria-label="Task kanban board"
      onTouchStart={phone ? event => { swipeStart.current = event.touches.length === 1 && !event.target.closest('button,textarea,input') ? event.touches[0] : null } : undefined}
      onTouchEnd={phone ? finishSwipe : undefined}>
    {lanes.map(column => <section key={column.id} data-kanban-column={column.readOnly ? undefined : column.id}
      hidden={phone && active !== column}
      className={`${styles.column} ${overColumn === column.id ? styles.over : ''}`} aria-labelledby={`${boardId}-${column.id}`}
      onDragOver={event => { if (draggedTask && !column.readOnly) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOverColumn(column.id) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOverColumn(null) }}
      onDrop={event => { event.preventDefault(); if (draggedTask && !column.readOnly) move(draggedTask, column.id) }}>
      <header className={styles.columnHead}><span className={styles.dot} style={{ background: column.color }} /><h4 id={`${boardId}-${column.id}`}>{column.label}</h4><span className={styles.count}>{grouped[column.id].length}</span></header>
      <div className={styles.list}>
        {grouped[column.id].map(task => {
          const hasSubtasks = Boolean(task.subtasks?.length)
          const movable = !column.readOnly && canMoveTask(task, enableDragDrop, currentEmployeeId) && Boolean(onStatusChange)
          const needsResponse = viewerAssignment(task, currentEmployeeId) === 'pending' && !task.deletedAt && task.status !== 'archived'
          const pending = (task.assignmentStatus === 'pending' || task.assignees?.some(a => a.assignmentStatus === 'pending')) && !task.assignees?.some(a => a.assignmentStatus === 'accepted')
          const reassignment = task.assignees?.some(a => a.assignmentStatus === 'rejected') && !task.assignees?.some(a => a.assignmentStatus === 'accepted')
          const recentlyRejected = task.lastRejectedAt && Date.now() - new Date(task.lastRejectedAt).getTime() < 86400000
          const due = dateLabel(task.dueDate)
          const overdue = due && new Date(task.dueDate) < new Date() && task.status !== 'completed'
          const done = task.subtasks?.filter(row => row.completed && !row.pendingAcceptance).length || 0
          const progress = hasSubtasks ? done / task.subtasks.length * 100 : 0
          const project = showProject && task.project && <button className={styles.tag} onClick={event => { event.stopPropagation(); onProjectClick?.(task.project._id || task.project) }} title={task.project.name}>{task.project.name || 'Project'}</button>
          const trigger = movable && <button className={styles.menuTrigger} aria-label={`Move ${task.title}`} aria-expanded={moveMenu === task._id}
            onClick={event => { event.stopPropagation(); setMoveMenu(moveMenu === task._id ? null : task._id) }}>
            {phone ? <>Update Status <HiOutlineChevronDown aria-hidden="true" /></> : <FaEllipsisH />}
          </button>
          const menu = movable && moveMenu === task._id && <div className={styles.menu} aria-label={`Move ${task.title} to`} onClick={event => event.stopPropagation()}>
            <p>Move to</p>
            {COLUMNS.map(destination => <button key={destination.id} disabled={destination.id === column.id} onClick={() => move(task, destination.id)}>
              <span className={styles.dot} style={{ background: destination.color }} />{destination.label}
            </button>)}
          </div>
          return <Fragment key={task._id}>{placeholder(column.id, task._id)}<motion.div layout={!reduced && Boolean(draggedTask)} style={slot && draggedTask?._id === task._id ? { display: 'none' } : undefined} initial={false} transition={{ duration: reduced ? 0 : .2, ease: 'easeOut' }}><article
            data-task-id={task._id} onPointerDown={event => movable && startPointerDrag(event, task)}
            className={`${styles.card} ${task.status === 'completed' ? styles.done : ''} ${draggedTask?._id === task._id ? styles.dragging : ''}`}
            tabIndex={0} aria-label={`${task.title}, ${column.label}`} draggable={movable}
            onDragStart={event => { if (dragCleanup.current || !movable) { event.preventDefault(); return } setMoveMenu(null); setDraggedTask(task); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', task._id) }}
            onDragEnd={() => { setDraggedTask(null); setOverColumn(null) }}
            onClick={() => { if (!suppressClick.current) onTaskClick?.(task) }}
            onKeyDown={event => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); onTaskClick?.(task) } if (event.key === 'Escape') setMoveMenu(null) }}>
            <div className={styles.top}>
              {phone ? <span className={styles.status}>{column.label}</span> : project}
              <span className={styles.priority} data-priority={task.priority}>{phone && <HiOutlineFlag aria-hidden="true" />}{task.priority || 'Normal'}</span>
              {!phone && trigger}
            </div>
            {!phone && menu}
            <h5 className={styles.title}>{task.title}</h5>
            {column.readOnly && <p className={styles.notice}>{task.status?.replaceAll('-', ' ')}</p>}
            {(pending || needsResponse) && <p className={styles.notice}>Pending acceptance{needsResponse && task.status && !columnIds.has(boardStatus(task)) ? ` · ${task.status.replaceAll('-', ' ')}` : ''}</p>}
            {hasSubtasks && <>
              <div className={styles.progress}><span>Milestones</span><span>{done}/{task.subtasks.length}</span></div>
              <div className={styles.meter} role="progressbar" aria-label="Milestones" aria-valuenow={done} aria-valuemin={0} aria-valuemax={task.subtasks.length}><span style={{ width: `${progress}%` }} /></div>
            </>}
            {recentlyRejected && <p className={styles.warning} title={task.lastRejectionReason}>Rejected{task.rejectionCount > 1 ? ` (${task.rejectionCount}x)` : ''}{task.lastRejectionReason ? `: ${task.lastRejectionReason}` : ''}</p>}
            {reassignment && !recentlyRejected && !pending && !needsResponse && <p className={styles.warning}>Needs reassignment</p>}
            <footer className={styles.foot}>
              {phone && showProject && (project || <span className={styles.tag}>Standalone Task</span>)}
              {due && <span className={overdue ? styles.warning : ''}>{phone && <HiOutlineCalendar aria-hidden="true" />}{due}{overdue ? ' · Overdue' : ''}</span>}
              {task.estimatedHours > 0 && <span title="Estimated time">{phone && 'ETA: '}{task.estimatedHours >= 8 && `${Math.floor(task.estimatedHours / 8)}d `}{(phone || task.estimatedHours % 8 > 0) && `${task.estimatedHours % 8}h`}</span>}
              <div className={styles.avatars}>{task.assignees?.slice(0, 3).map((assignee, index) => <span key={assignee._id || index} className={styles.avatar} data-status={assignee.assignmentStatus} title={`${assignee.user?.firstName || ''} ${assignee.user?.lastName || ''} (${assignee.assignmentStatus || 'assigned'})`}><ProfileAvatar person={assignee.user} style={{ fontSize: 11, background: 'inherit' }} /></span>)}{task.assignees?.length > 3 && <span className={styles.avatar}>+{task.assignees.length - 3}</span>}</div>
            </footer>
            {phone && (movable || onDelete) && <div className={styles.phoneActions}>
              {trigger}
              {onDelete && <button type="button" aria-label={`Delete ${task.title}`} onClick={event => { event.stopPropagation(); onDelete(task) }}>
                <HiOutlineTrash aria-hidden="true" />
              </button>}
            </div>}
            {phone && menu}
            {needsResponse && onRespondAssignment && (
              <AssignmentActions task={task} onRespond={onRespondAssignment}
                busy={respondingTo === task._id} disabled={Boolean(respondingTo)} />
            )}
            {task.assignees?.some(a => a.assignmentStatus === 'pending') && !pending && !needsResponse && <p className={styles.notice}>Awaiting acceptance</p>}
          </article></motion.div></Fragment>
        })}
        {placeholder(column.id, null)}
        {!grouped[column.id].length && slot?.column !== column.id && <p className={styles.empty}>{draggedTask ? 'Drop task here' : 'No tasks here yet'}</p>}
      </div>
    </section>)}
    </div>
  </>
}
