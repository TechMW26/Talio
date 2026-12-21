'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { FaBell, FaCheck, FaChevronDown, FaChevronLeft, FaChevronRight, FaComment, FaExclamation, FaHourglassHalf, FaTasks, FaTimes } from 'react-icons/fa'

// Adapted from React Bits SourceStack. Keep Talio's original interactive card
// instead of turning the preview into a link.
const kinds = {
  message: ['messages', FaComment],
  announcement: ['announcements', FaBell],
  leave_approval: ['leave requests', FaHourglassHalf],
  expense_approval: ['expense requests', FaHourglassHalf],
  travel_approval: ['travel requests', FaHourglassHalf],
  meeting_invitation: ['meeting invites', FaBell],
  leave_status_update: ['leave updates', FaBell],
  expense_status_update: ['expense updates', FaBell],
  travel_status_update: ['travel updates', FaBell],
  payroll_update: ['payroll updates', FaBell],
  document_update: ['document updates', FaBell],
  helpdesk_ticket: ['ticket updates', FaBell],
  probation_approval: ['probation reviews', FaHourglassHalf],
  success: ['confirmations', FaCheck],
  error: ['errors', FaExclamation],
  loading: ['in progress', FaHourglassHalf],
  blank: ['updates', FaBell],
}

export function groupToasts(items, getType = item => item.type) {
  const groups = new Map()
  for (const item of items) {
    const type = String(getType(item) || 'notification')
    if (!groups.has(type)) groups.set(type, [])
    groups.get(type).push(item)
  }
  return Array.from(groups)
}

export default function SourceStack({ items, type, children, onClear, persistent = false, expiry, onPause }) {
  const itemId = item => persistent ? item._id : item.id
  const [selectedId, setSelectedId] = useState(null)
  const [visited, setVisited] = useState(() => new Set())
  const [hoveredId, setHoveredId] = useState(null)
  const [focused, setFocused] = useState(false)
  const root = useRef(null)
  const toggle = useRef(null)
  const panelId = useId()
  const count = items.length
  const grouped = count > 1
  const index = Math.max(0, items.findIndex(item => itemId(item) === selectedId))
  const selected = items[index]
  const activeId = selected && itemId(selected)
  const open = grouped && selectedId != null
  const visible = !grouped || open
  const hovered = hoveredId != null && items.some(item => itemId(item) === hoveredId)
  const paused = open || hovered || focused
  const first = Math.max(0, Math.min(index - 1, count - 3))
  const [label, Icon] = Object.hasOwn(kinds, type) ? kinds[type]
    : type.startsWith('task') ? ['task updates', FaTasks]
    : type.startsWith('project') ? ['project updates', FaTasks]
    : [persistent ? 'requests' : 'notifications', FaBell]
  const urgent = persistent && items.find(item => item.priority === 'urgent')
  const summary = urgent ? `Urgent: ${urgent.title}` : items[0]?.title || items[0]?.preview || items[0]?.message
  const clear = useRef(onClear)
  clear.current = onClear

  useEffect(() => {
    // Keep the current decision in view if another arrives while editing.
    if (!grouped && !persistent) setSelectedId(null)
    else if (visible) setSelectedId(activeId)
    if (persistent && visible && !visited.has(activeId)) {
      setVisited(previous => new Set(previous).add(activeId))
    }
  }, [activeId, grouped, persistent, visible, visited])

  useEffect(() => {
    if (!open) return
    const outside = event => {
      if (!root.current?.contains(event.target)) setSelectedId(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  useEffect(() => {
    if (!paused || !onPause) return
    return onPause(panelId)
  }, [paused, onPause, panelId])

  // A removed child can swallow mouseout and blur. Scope hover to a live ID
  // and release focus when its button disappears, or all toasts stay paused.
  useEffect(() => {
    if (focused && !root.current?.contains(document.activeElement)) setFocused(false)
  }, [activeId, grouped, open, focused])

  // One deadline per transient stack. A new arrival gets a full reading window.
  const latestId = items[0] && itemId(items[0])
  useEffect(() => {
    if (!expiry || !grouped || paused) return
    const timer = setTimeout(() => clear.current?.(), expiry)
    return () => clearTimeout(timer)
  }, [expiry, grouped, paused, latestId])

  if (!count) return null
  const pages = persistent
    ? items.filter(item => (visible && item === selected) || visited.has(itemId(item)))
    : visible ? [selected] : []
  const select = (next, focus) => {
    const target = (count + next) % count
    setSelectedId(itemId(items[target]))
    if (focus) requestAnimationFrame(() => root.current?.querySelector(`[data-source="${target}"]`)?.focus())
  }
  function handleKey(event) {
    if (!open || event.target.closest('input, textarea, select, [contenteditable="true"]')) return
    const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: count - 1 }
    if (event.key === 'Escape') {
      setSelectedId(null)
      toggle.current?.focus()
    } else if (Object.hasOwn(target, event.key)) {
      select(target[event.key], event.target.matches('[data-source], .source-stack__page *'))
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  return <div ref={root} className={`source-stack${grouped ? ' talio-notification-card' : ''}`}
    data-kind={type} data-expanded={open} onKeyDown={handleKey}
    onMouseEnter={() => setHoveredId(activeId)} onMouseLeave={() => setHoveredId(null)}
    onMouseMove={hoveredId !== activeId ? () => setHoveredId(activeId) : undefined}
    onFocusCapture={() => setFocused(true)}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}>
    {grouped && <div className="source-stack__bar">
      <div className="source-stack__marks">
        {items.slice(first, first + 3).map((item, offset) => {
          const n = first + offset
          return <button type="button" key={itemId(item)} className="source-stack__mark"
            data-source={n} aria-pressed={n === index} aria-label={`Show notification ${n + 1} of ${count}`}
            disabled={!open} aria-hidden={!open} tabIndex={open && n === index ? 0 : -1}
            onClick={() => select(n)}>
            <Icon aria-hidden="true" />
          </button>
        })}
      </div>
      <button ref={toggle} type="button" className="source-stack__toggle"
        aria-expanded={open} aria-controls={panelId}
        aria-label={`${open ? 'Collapse' : 'Expand'} ${count} ${label}`}
        onClick={() => setSelectedId(open ? null : urgent ? itemId(urgent) : latestId)}>
        <span role="status" aria-atomic="true">
          {open ? `${index + 1} / ${count}` : `${count} ${label}`}
          {!open && typeof summary === 'string' && <small>{summary}</small>}
        </span>
        <FaChevronDown aria-hidden="true" />
      </button>
      {open ? <>
        <button type="button" className="notice-close" aria-label="Previous notification" onClick={() => select(index - 1)}><FaChevronLeft /></button>
        <button type="button" className="notice-close" aria-label="Next notification" onClick={() => select(index + 1)}><FaChevronRight /></button>
      </> : onClear && <button type="button" className="notice-close" aria-label={`Dismiss all ${count} ${label}`}
        title="Dismiss this group" onClick={onClear}><FaTimes /></button>}
    </div>}
    <div id={panelId} className="source-stack__panel" hidden={!visible}>
      {/* Persistent cards own their drafts, confirmations and in-flight actions. */}
      {pages.map(item =>
        <div key={itemId(item)} hidden={item !== selected} className="source-stack__page">
          {children(item, grouped)}
        </div>
      )}
    </div>
  </div>
}
