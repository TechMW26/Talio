'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import MobileHome from './MobileHome'
import { groupDashboardWidgets, isWideDashboardWidget, paginateDashboardWidgets } from '@/lib/dashboardSections'
import { WIDGET_REGISTRY, getWidgetsForRole } from '@/lib/widgetRegistry'
import { getTimezone } from '@/lib/timezone'
import styles from './HomeDashboard.module.css'

const titles = { attendance: 'Attendance', work: 'Work & approvals', people: 'People & updates', overview: 'Reports' }
const previews = ['today-tasks', 'leave-requests', 'announcements', 'leave-balance', 'project-tasks', 'holidays']

// Defer off-screen feeds until the user scrolls to them or selects their view.
function StackContent({ first, children }) {
  const placeholder = useRef(null)
  const [mounted, setMounted] = useState(first)
  useEffect(() => {
    if (mounted) return
    if (first || typeof IntersectionObserver === 'undefined') {
      setMounted(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setMounted(true)
    })
    observer.observe(placeholder.current)
    return () => observer.disconnect()
  }, [first, mounted])
  return mounted || first ? children : <div ref={placeholder} className="min-h-32" aria-hidden="true" />
}

function Welcome({ displayName, profile, timeZone }) {
  const [date, setDate] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setDate(new Date()), 60000)
    return () => clearInterval(timer)
  }, [])
  const zone = getTimezone(timeZone)
  const hour = Number(date.toLocaleTimeString('en-IN', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }))
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  return <div className={styles.welcome}>
    {profile && <Link href="/dashboard/profile" aria-label="My profile"><ProfileAvatar person={profile} size={48} /></Link>}
    <div>
      <h1>{greeting}{displayName ? `, ${displayName}` : ''}</h1>
      <time>{date.toLocaleDateString('en-IN', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</time>
    </div>
  </div>
}

export default function CustomizableDashboard({
  userRole = 'employee', displayName = '', widgetComponents,
  className = '', compact = false, tablet = false, profile, agenda, timeZone, features, extraPreviews = [],
}) {
  const [category, setCategory] = useState('today')
  const [pageIndex, setPageIndex] = useState(0)
  const panelRef = useRef(null)
  // UnifiedDashboard supplies feature/access-gated components. Enable every
  // permitted registered widget, independent of legacy customization storage.
  // Department heads use the full-access dashboard matrix in UnifiedDashboard;
  // its supplied components still enforce feature permissions and data scope.
  const effectiveRole = ({ department_head: 'admin', department_manager: 'employee', team_leader: 'employee', team_lead: 'employee' })[userRole] || userRole
  const orderedWidgets = getWidgetsForRole(effectiveRole).filter(widget => widgetComponents[widget.id])
  if (compact) return <MobileHome tablet={tablet} widgets={orderedWidgets} widgetComponents={widgetComponents}
    features={features} profile={profile} displayName={displayName} agenda={agenda} timeZone={timeZone} />

  const workday = orderedWidgets.find(widget => widget.id === 'check-in-out')
  const sections = groupDashboardWidgets(orderedWidgets.filter(widget => widget !== workday))
  if (workday || agenda) sections.unshift({ id: 'today', title: 'Today' })
  const section = sections.find(item => item.id === category) || sections[0]
  // Keep shortcuts above the feeds without reshuffling the other view pairs.
  const shortcuts = section?.widgets?.find(widget => widget.id === 'quick-actions')
  const pages = paginateDashboardWidgets(section?.widgets || [])
    .map(page => page.filter(widget => widget !== shortcuts))
    .filter(page => page.length)
  const currentPage = Math.min(pageIndex, Math.max(0, pages.length - 1))
  const today = section?.id === 'today'
  const highlights = previews.map(id => orderedWidgets.find(widget => widget.id === id)).filter(Boolean)
    .filter((widget, index) => index < 2 || extraPreviews.includes(widget.id))
  const chooseCategory = id => { setCategory(id); setPageIndex(0) }
  function navigateTabs(event, index) {
    const key = event.key
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
    event.preventDefault()
    const next = key === 'Home' ? 0 : key === 'End' ? sections.length - 1 : (index + (key === 'ArrowRight' ? 1 : -1) + sections.length) % sections.length
    chooseCategory(sections[next].id)
    event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus()
  }

  function focusPage(index) {
    setPageIndex(index)
    panelRef.current.scrollTop = 0
    for (const column of panelRef.current.querySelectorAll('[data-widget-stack]')) column.scrollTop = 0
  }

  function widgetPanel(widget, order) {
    return <div key={widget.id} className={`dashboard-widget-enter ${styles.widget} ${isWideDashboardWidget(widget.id) ? styles.wide : ''}`}
      style={order === undefined ? undefined : { '--widget-order': order }}>
      <div className={styles.widgetContent} data-scrollable-widget={WIDGET_REGISTRY[widget.id]?.scrollableList === true || undefined}>
        {order === undefined ? widgetComponents[widget.id] :
          <StackContent first={order < 2}>{widgetComponents[widget.id]}</StackContent>}
      </div>
    </div>
  }

  function stacks(groups, selected = 0) {
    const columns = [[], []]
    // Alternate sides so large feeds such as leave requests and project tasks
    // don't share a column. Keep each widget mounted when its view is selected.
    groups.forEach((page, index) => page.forEach((widget, side) => {
      const column = page.length === 1 ? 0 : (index + side) % 2
      const rank = (index - selected + groups.length) % groups.length
      columns[column].push({ widget, order: rank * 2 + side })
    }))
    return columns.map((items, column) => items.length > 0 &&
      <div key={column} className={styles.stack} data-widget-stack="">
        {items.sort((a, b) => a.order - b.order).map(({ widget, order }) => widgetPanel(widget, order))}
      </div>)
  }

  return <div className={`${styles.dashboard} ${className}`} data-dashboard-widget-area>
    <header className={styles.header}>
      <Welcome profile={profile} displayName={displayName} timeZone={timeZone} />
      {section && <div className={styles.tabs} role="tablist" aria-label="Dashboard categories">
        {sections.map((item, index) => <button key={item.id} type="button" role="tab" id={`home-tab-${item.id}`}
          aria-selected={section.id === item.id} aria-controls="home-panel" tabIndex={section.id === item.id ? 0 : -1}
          onKeyDown={event => navigateTabs(event, index)} onClick={() => chooseCategory(item.id)}>
          {titles[item.id] || item.title}
        </button>)}
      </div>}
    </header>
    {!section ? <section className={styles.empty}><h2>No widgets available</h2><p>Your permitted workspace widgets will appear here when available.</p></section> :
      <section key={section.id} ref={panelRef} role="tabpanel" id="home-panel" aria-labelledby={`home-tab-${section.id}`} tabIndex={0} className={styles.panel}>
        {today ? <>
          <div className={styles.today}>
            {workday && widgetComponents[workday.id]}
            {agenda}
          </div>
          {highlights.length > 0 && <div className={styles.highlights}>{stacks(paginateDashboardWidgets(highlights))}</div>}
        </> : <>
          {pages.length > 1 && <nav aria-label="Widget views" className={styles.views}>
            {pages.map((page, index) => <button key={page[0].id} type="button"
              aria-current={index === currentPage ? 'page' : undefined} onClick={() => focusPage(index)}>
              {page.map(widget => widget.name).join(' · ')}
            </button>)}
          </nav>}
          {shortcuts && widgetComponents[shortcuts.id]}
          {pages.length > 0 && <div className={styles.slide}>
            {section.id !== 'attendance' ? stacks(pages, currentPage)
              : pages[currentPage].some(widget => isWideDashboardWidget(widget.id))
                ? pages[currentPage].map(widget => widgetPanel(widget))
                : stacks([pages[currentPage]])}
          </div>}
        </>}
      </section>}
  </div>
}
