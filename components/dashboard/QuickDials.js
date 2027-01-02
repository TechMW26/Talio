'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { HiOutlinePlus, HiOutlineSquares2X2, HiOutlineUserCircle } from 'react-icons/hi2'
import { getMenuItemsForRole } from '@/utils/roleBasedMenus'
import { getMenuTemplateRole, getUserMenuPermissions } from '@/utils/rbacMenu'
import { filterMenuByPermissions } from '@/utils/permissionFilters'
import { filterMenuItemsByFeatures } from '@/lib/planFeatures'
import styles from './MobileHome.module.css'

const shortNames = {
  'today-tasks': 'Tasks', 'leave-balance': 'Leave', 'team-attendance': 'Team',
  'leave-requests': 'Requests', 'employee-directory': 'Directory', 'announcements': 'Updates',
  'project-tasks': 'Project tasks', 'attendance-summary': 'Time',
}
export const tools = { id: 'tools', name: 'Quick tools', label: 'Tools', icon: HiOutlineSquares2X2 }

// Resolve stored IDs against today's authorized menu. Never navigate to a URL from storage.
export function dashboardPages(profile, features) {
  const pages = [{ id: '/dashboard/profile', name: 'My profile', icon: HiOutlineUserCircle }]
  if (!profile || !features) return pages
  const menu = filterMenuItemsByFeatures(getMenuItemsForRole(getMenuTemplateRole(profile)), features)
  const permitted = filterMenuByPermissions(menu, getUserMenuPermissions(profile), profile.role)
  const names = { '/dashboard/calendar': 'Calendar', '/dashboard/todo': 'To-dos' }
  for (const item of permitted) {
    for (const page of item.submenu || [item]) {
      if (!page.path?.startsWith('/dashboard/') || pages.some(p => p.id === page.path)) continue
      pages.push({ id: page.path, name: names[page.path] || page.name, icon: page.icon || item.icon,
        group: item.submenu ? item.name : undefined })
    }
  }
  return pages
}

export function resolveDials(saved, widgets, pages) {
  const choices = [
    ...widgets.filter(w => w.id !== 'check-in-out').map(w => ({ ...w, label: shortNames[w.id] })),
    tools, ...pages,
  ]
  const byId = new Map(choices.map(item => [item.id, item]))
  const used = new Set()
  function take(id) {
    if (!byId.has(id) || used.has(id)) return null
    used.add(id)
    return byId.get(id)
  }
  const slots = Array.from({ length: 4 }, (_, index) => take(saved[index]))
  const defaults = ['today-tasks', 'leave-balance', 'team-attendance', '/dashboard/calendar',
    '/dashboard/meetings', '/dashboard/todo', ...Object.keys(shortNames), '/dashboard/profile', ...byId.keys()]
  if (!slots[3]) slots[3] = take(tools.id)
  return { choices, slots: slots.map(slot => slot || take(defaults.find(id => byId.has(id) && !used.has(id)))) }
}

function Dial({ item, index, onEdit, onOpen }) {
  const timer = useRef(null)
  const start = useRef(null)
  const held = useRef(false)
  function cancel() { clearTimeout(timer.current); start.current = null }
  useEffect(() => cancel, [])
  const Icon = item ? item.icon || HiOutlineSquares2X2 : HiOutlinePlus
  const content = <><span><Icon aria-hidden="true" /></span>{item ? item.label || item.name : 'Add'}</>
  const events = {
    onPointerDown(event) {
      cancel()
      held.current = false
      if (event.button > 0 || event.isPrimary === false) return
      start.current = [event.clientX, event.clientY]
      timer.current = setTimeout(() => {
        held.current = true
        onEdit(index)
      }, 500)
    },
    onPointerMove(event) {
      if (start.current && Math.hypot(event.clientX - start.current[0], event.clientY - start.current[1]) > 10) cancel()
    },
    onPointerLeave: cancel, onPointerCancel: cancel, onPointerUp: cancel,
    onContextMenu(event) {
      event.preventDefault()
      cancel()
      if (!held.current) onEdit(index)
      held.current = true
    },
    onClick(event) {
      cancel()
      if (held.current && event.detail !== 0) event.preventDefault()
      else if (!item) onEdit(index)
      else if (!item.id.startsWith('/')) onOpen(event, item.id)
      held.current = false
    },
  }
  return item?.id.startsWith('/')
    ? <Link href={item.id} prefetch={false} draggable={false} {...events}>{content}</Link>
    : <button type="button" {...events}>{content}</button>
}

export default function QuickDials({ slots, choices, onOpen, onSave, temporary, tablet }) {
  const dialog = useRef(null)
  const [editing, setEditing] = useState(null)
  const [search, setSearch] = useState('')
  useEffect(() => {
    if (editing !== null && !dialog.current.open) dialog.current.showModal()
  }, [editing])
  function edit(index) {
    setEditing(index)
    setSearch('')
  }
  function choose(id) {
    const ids = slots.map(item => item?.id ?? null)
    const previous = ids.indexOf(id)
    if (previous !== -1) ids[previous] = ids[editing]
    ids[editing] = id
    onSave(ids)
    dialog.current.close()
  }
  const matches = choices.filter(item =>
    [item.name, item.label, item.group].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  return <section className={styles.dials} aria-label="Quick dial">
    <div className={styles.dialHeading}>
      <h2>{tablet ? 'Quick dial' : 'Quick actions'}</h2>
      <button type="button" aria-label="Edit quick dial" onClick={() => edit(0)}>Edit</button>
    </div>
    <div className={styles.shortcuts} role="group" aria-label="Shortcuts">
      {slots.map((item, index) => <Dial key={index} item={item} index={index} onEdit={edit} onOpen={onOpen} />)}
    </div>
    {temporary && <p role="status">Changes are temporary. Device storage is unavailable.</p>}
    {editing !== null && <dialog className={styles.picker} ref={dialog} aria-label="Edit quick dial"
      onClose={() => setEditing(null)}>
      <div className={styles.dialHeading}>
        <h2>Edit quick dial</h2>
        <button type="button" onClick={() => dialog.current.close()}>Done</button>
      </div>
      <div className={styles.positions} role="group" aria-label="Choose a position">
        {slots.map((slot, i) => <button key={i} type="button" aria-pressed={i === editing}
          onClick={() => { setEditing(i); setSearch('') }}>{slot?.label || slot?.name || 'Add'}</button>)}
      </div>
      <input type="search" aria-label="Find a shortcut" value={search} onChange={event => setSearch(event.target.value)}
        placeholder="Find a page or widget" />
      <div className={styles.choices} key={editing}>
        {!matches.length && <p>No matching shortcuts.</p>}
        {['Pages', 'Widgets'].map(group => {
          const items = matches.filter(item => item.id.startsWith('/') === (group === 'Pages'))
          return items.length > 0 && <section key={group}>
            <h3>{group}</h3>
            {items.map(item => {
              const position = slots.findIndex(slot => slot?.id === item.id)
              return <button key={item.id} type="button" onClick={() => choose(item.id)}>
                <span>{item.name}{item.group && <small>{item.group}</small>}</span>
                {position >= 0 && <small>{position === editing ? 'Current' : 'Swap'}</small>}
              </button>
            })}
          </section>
        })}
      </div>
    </dialog>}
  </section>
}
