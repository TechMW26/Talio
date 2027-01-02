'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  HiOutlineArrowLeft, HiOutlineBriefcase, HiOutlineCalendar, HiOutlineChartBar,
  HiOutlineChevronDown, HiOutlineChevronRight, HiOutlineUsers,
} from 'react-icons/hi2'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { groupDashboardWidgets } from '@/lib/dashboardSections'
import { getTimezone } from '@/lib/timezone'
import { getEmployeeId, getUserId } from '@/utils/userHelper'
import QuickDials, { dashboardPages, resolveDials, tools } from './QuickDials'
import HomeTrends from './HomeTrends'
import ActionableInsights from './ActionableInsights'
import dashboard from './HomeDashboard.module.css'
import styles from './MobileHome.module.css'

const actions = [
  ['/dashboard/leave/approvals', 'Review leave'],
  ['/dashboard/leave/apply', 'Apply for leave'],
  ['/dashboard/projects/approvals', 'Review approvals'],
  ['/dashboard/todo', 'Open to-dos'],
  ['/dashboard/meetings', 'View meetings'],
  ['/dashboard/calendar', 'Open calendar'],
]
const sectionIcons = { attendance: HiOutlineCalendar, work: HiOutlineBriefcase, people: HiOutlineUsers, overview: HiOutlineChartBar }

function Welcome({ displayName, profile, timeZone, today }) {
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
  const Icon = sectionIcons[section.id] || HiOutlineBriefcase
  const rows = widgets.map(widget => <button key={widget.id} type="button" onClick={event => open(event, widget.id)}>
    {widget.name}<HiOutlineChevronRight aria-hidden="true" />
  </button>)
  if (tablet) return <section className={styles.links}>
    <h2>{title}</h2>
    {rows}
  </section>
  return <details className={styles.section}>
    <summary><Icon aria-hidden="true" />{title}<HiOutlineChevronRight aria-hidden="true" /></summary>
    {rows}
  </details>
}

export default function MobileHome(props) {
  const { profile } = props
  const tenant = profile?.tenant?.databaseName || profile?.databaseName || profile?.companyId?._id || profile?.companyId
  const user = getUserId(profile) || getEmployeeId(profile)
  const storageKey = tenant && user ? 'talio:quick-dials:' + JSON.stringify([tenant, user]) : null
  return <HomeContent key={storageKey} storageKey={storageKey} {...props} />
}

function HomeContent({ widgets, widgetComponents, profile, displayName, agenda, timeZone, tablet, features, storageKey }) {
  const [today, setToday] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date()), 60000)
    return () => clearInterval(timer)
  }, [])
  const [saved, setSaved] = useState(() => {
    try {
      const ids = storageKey && JSON.parse(localStorage.getItem(storageKey))
      return Array.isArray(ids) ? ids : []
    } catch { return [] }
  })
  const [temporary, setTemporary] = useState(false)
  function save(ids) {
    setSaved(ids)
    try {
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify(ids))
      setTemporary(!storageKey)
    } catch { setTemporary(true) }
  }
  const [selected, setSelected] = useState(null)
  const opener = useRef(null)
  const back = useRef(null)
  // Use the same intersection of role and enabled features as the large dashboard.
  const allowed = new Map(widgets.map(widget => [widget.id, widget]))
  const current = selected === tools.id ? tools : allowed.get(selected)
  const pages = useMemo(() => dashboardPages(profile, features), [profile, features])
  const { choices, slots } = resolveDials(saved, widgets, pages)
  const pinned = new Set(slots.map(slot => slot?.id))
  const paths = new Set(pages.map(page => page.id))
  const links = actions.filter(([path]) => paths.has(path) && !pinned.has(path)).slice(0, tablet ? 3 : 2)
  const sections = groupDashboardWidgets([...widgets, tools].filter(widget =>
    widget.id !== 'check-in-out' && !pinned.has(widget.id)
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

  const dials = <QuickDials slots={slots} choices={choices} onOpen={open} onSave={save} temporary={temporary} tablet={tablet} />
  const shortcuts = links.length > 0 && <nav aria-label="Quick actions" className={styles.actions}>
    {links.map(([path, text]) => {
      const Icon = pages.find(page => page.id === path)?.icon || HiOutlineChevronRight
      return <Link key={path} prefetch={false} href={path}>{text}{!tablet && <Icon aria-hidden="true" />}</Link>
    })}
  </nav>
  return <>
    <div className={styles.home} hidden={Boolean(current)} data-compact-home>
      <Welcome displayName={displayName} profile={profile} timeZone={getTimezone(timeZone)} today={today} />
      <div className={styles.today}>
        {allowed.has('check-in-out') && widgetComponents['check-in-out']}
        {tablet && dials}
        <HomeTrends today={today} timeZone={getTimezone(timeZone)}
          employeeId={allowed.has('attendance-summary') && paths.has('/dashboard/attendance') && getEmployeeId(profile)}
          showTasks={(allowed.has('today-tasks') || allowed.has('project-tasks')) && paths.has('/dashboard/projects/my-tasks')} />
        {tablet && columns[0]}
      </div>
      <div className={styles.browse}>
        {tablet && shortcuts}
        {agenda}
        {tablet ? columns[1] : <>
          {dials}
          {shortcuts}
          {columns[1].length > 0 && <section className={styles.workspace}>
            <h2>Workspace</h2>
            <div>{columns[1]}</div>
          </section>}
        </>}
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
