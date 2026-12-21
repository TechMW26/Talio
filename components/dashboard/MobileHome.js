'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { HiOutlineArrowLeft, HiOutlineChevronDown, HiOutlineChevronRight } from 'react-icons/hi2'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { groupDashboardWidgets } from '@/lib/dashboardSections'
import { getTimezone } from '@/lib/timezone'
import ActionableInsights from './ActionableInsights'
import dashboard from './HomeDashboard.module.css'
import styles from './MobileHome.module.css'

const shortcuts = [
  ['today-tasks', 'Tasks'],
  ['leave-balance', 'Leave'],
  ['team-attendance', 'Team'],
  ['leave-requests', 'Requests'],
  ['employee-directory', 'Directory'],
  ['announcements', 'Updates'],
  ['project-tasks', 'Projects'],
  ['attendance-summary', 'Time'],
]
const tools = { id: 'tools', name: 'Quick tools' }
function Welcome({ displayName, profile, timeZone }) {
  const [today, setToday] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date()), 60000)
    return () => clearInterval(timer)
  }, [])
  const hour = Number(today.toLocaleTimeString('en-IN', { timeZone, hour: '2-digit', hourCycle: 'h23' }))
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  return <header className={styles.welcome}>
    <div>
      <time>{today.toLocaleDateString('en-IN', { timeZone, weekday: 'long', month: 'short', day: 'numeric' })}</time>
      <h1>{greeting}{displayName && `, ${displayName}`}</h1>
    </div>
    <Link href="/dashboard/profile" aria-label="My profile"><ProfileAvatar person={profile} size={44} /></Link>
  </header>
}

function WidgetGroup({ section, tablet, open }) {
  const { title, widgets } = section
  const rows = widgets.map(widget => <button key={widget.id} type="button" onClick={event => open(event, widget.id)}>
    {widget.name}<HiOutlineChevronRight aria-hidden="true" />
  </button>)
  if (tablet) return <section className={styles.links}>
    <h2>{title}</h2>
    {rows}
  </section>
  return <details className={styles.section}>
    <summary>{title}<HiOutlineChevronDown aria-hidden="true" /></summary>
    {rows}
  </details>
}

export default function MobileHome({ widgets, widgetComponents, profile, displayName, agenda, timeZone, tablet }) {
  const [selected, setSelected] = useState(null)
  const opener = useRef(null)
  const back = useRef(null)
  // Use the same intersection of role and enabled features as the large dashboard.
  const allowed = new Map(widgets.map(widget => [widget.id, widget]))
  const current = selected === tools.id ? tools : allowed.get(selected)
  const pinned = shortcuts.filter(([id]) => allowed.has(id)).slice(0, 3)
  const sections = groupDashboardWidgets(widgets.filter(widget =>
    widget.id !== 'check-in-out' && !pinned.some(([id]) => id === widget.id)
  ))
  // Put related tools directly under the workday and the agenda. The phone
  // keeps its original single-column order and collapsible groups.
  const columns = [[], []]
  for (const section of sections) {
    const underWorkday = tablet && ['work', 'overview'].includes(section.id)
    columns[underWorkday ? 0 : 1].push(<WidgetGroup key={section.id} section={section} tablet={tablet} open={open} />)
  }

  useEffect(() => {
    if (current) back.current?.focus({ preventScroll: true })
    else if (opener.current) {
      opener.current.focus({ preventScroll: true })
      opener.current = null
      setSelected(null)
    }
  }, [current])

  function open(event, id) {
    opener.current = event.currentTarget
    setSelected(id)
  }

  return <>
    <div className={styles.home} hidden={Boolean(current)} data-compact-home>
      <Welcome displayName={displayName} profile={profile} timeZone={getTimezone(timeZone)} />
      <div className={styles.today}>
        {allowed.has('check-in-out') && widgetComponents['check-in-out']}
        <div className={styles.shortcuts} role="group" aria-label="Shortcuts">
          {[...pinned, [tools.id, 'Tools']].map(([id, label]) => (
            <button key={id} type="button" onClick={event => open(event, id)}>
              {label}
            </button>
          ))}
        </div>
        {columns[0]}
      </div>
      <div className={styles.browse}>
        {agenda}
        {columns[1]}
      </div>
    </div>
    {current && <section aria-label={current.name} className={styles.detail}>
      <button type="button" className={styles.back} ref={back} onClick={() => setSelected(null)}>
        <HiOutlineArrowLeft aria-hidden="true" /> Back to home
      </button>
      {current === tools
        ? <div className={dashboard.tools}><ActionableInsights vertical /></div>
        : <div className={dashboard.widgetContent} data-scrollable-widget={current.scrollableList || undefined}>
            {widgetComponents[current.id]}
          </div>}
    </section>}
  </>
}
