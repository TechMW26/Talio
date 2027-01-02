'use client'

import { useId, useState } from 'react'
import { HiOutlineAdjustmentsHorizontal, HiOutlineChartBar, HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlineListBullet, HiOutlineMagnifyingGlass, HiOutlinePlus, HiOutlineViewColumns } from 'react-icons/hi2'
import { Button } from '@/components/ui/fernly'
import { Heading1, NativeButton, NativeInput, NativeSelect } from '@/components/ui/fernly/native'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import PriorityFilter from '@/components/projects/PriorityFilter'
import WorkSummary from '@/components/projects/WorkSummary'
import styles from './TaskToolbar.module.css'

export default function TaskToolbar({
  onBack, onAssign, counts, projects, filters, setFilters, search, setSearch,
  month, onPrevious, onNext, current, view, setView,
}) {
  const [expanded, setExpanded] = useState(false)
  const fields = useId()
  const filterCount = Object.values(filters).filter(value => value !== 'all').length
  const setFilter = (name, value) => setFilters(prev => ({ ...prev, [name]: value }))
  const assigned = Boolean(onBack)
  const viewport = useDashboardViewport()
  const phone = viewport === 'phone'
  const [showBreakdown, setShowBreakdown] = useState(false)
  const breakdownId = useId()
  const compact = viewport === 'phone' || viewport === 'tablet'
  const monthSwitch = (
    <div className={styles.month}>
      <NativeButton aria-label="Previous month" onClick={onPrevious}><HiOutlineChevronLeft /></NativeButton>
      <span aria-live="polite">{month}</span>
      <NativeButton aria-label="Next month" disabled={current} onClick={onNext}><HiOutlineChevronRight /></NativeButton>
    </div>
  )

  const totals = <>
    {compact && <span>{month}</span>}
    <span>{counts.Total ?? 0} {counts.Total === 1 ? 'task' : 'tasks'}</span>
    {counts.Overdue > 0 && <span className={styles.late}>{counts.Overdue} overdue</span>}
  </>
  return <>
    <header className={styles.head}>
      {assigned && <NativeButton aria-label="Back to projects" onClick={onBack}><HiOutlineChevronLeft /></NativeButton>}
      <div className={styles.title}>
        <Heading1>{assigned ? 'Assigned Tasks' : 'My Tasks'}</Heading1>
        {phone && <div className={styles.caption}>{totals}</div>}
      </div>
      <Button color="primary" onPress={onAssign}>{phone && <HiOutlinePlus aria-hidden="true" />}Assign Task</Button>
    </header>
    {!phone && <details className={styles.summary}>
      <summary>
        {totals}
        <span>Breakdown</span>
      </summary>
      <WorkSummary counts={counts} />
    </details>}
    <div className={styles.tools} data-dashboard-filters>
      {!compact && monthSwitch}
      {!phone && <div className={styles.view} role="group" aria-label="Task view">
        <NativeButton aria-pressed={view === 'kanban'} aria-label="Kanban view" onClick={() => setView('kanban')}>Board</NativeButton>
        <NativeButton aria-pressed={view === 'list'} aria-label="List view" onClick={() => setView('list')}>List</NativeButton>
      </div>}
      <label className={styles.search}>
        <HiOutlineMagnifyingGlass aria-hidden="true" />
        <NativeInput type="search" placeholder="Search tasks" aria-label="Search tasks" value={search}
          onChange={event => setSearch(event.target.value)} />
      </label>
      <NativeButton className={styles.toggle} aria-expanded={expanded} aria-controls={fields}
        onClick={() => setExpanded(open => !open)}>
        {phone && <HiOutlineAdjustmentsHorizontal aria-hidden="true" />}<span>Filters{filterCount > 0 ? ` (${filterCount})` : ''}</span>
      </NativeButton>
      <div hidden={!expanded} className={styles.filters} id={fields}>
        {compact && monthSwitch}
        <NativeSelect value={filters.project} aria-label="Filter by project" onChange={e => setFilter('project', e.target.value)}>
          <option value="all">All projects</option>
          {filters.project !== 'all' && !projects.some(project => project._id === filters.project) &&
            <option value={filters.project}>Selected project</option>}
          {projects.map(project => <option key={project._id} value={project._id}>{project.name}</option>)}
        </NativeSelect>
        <NativeSelect value={filters.status} aria-label="Filter by status" onChange={e => setFilter('status', e.target.value)}>
          <option value="all">All statuses</option>
          <option value="todo">To do</option>
          <option value="in-progress">In progress</option>
          <option value="review">In review</option>
          <option value="completed">Completed</option>
          {!assigned && <option value="blocked">Blocked</option>}
        </NativeSelect>
        <PriorityFilter value={filters.priority} onChange={value => setFilter('priority', value)} />
        {filterCount > 0 && <NativeButton onClick={() => setFilters({ project: 'all', priority: 'all', status: 'all' })}>Clear filters</NativeButton>}
      </div>
    </div>
    {phone && <>
      <div className={styles.phoneView}>
        <button type="button" onClick={() => setView(view === 'kanban' ? 'list' : 'kanban')}>
          {view === 'kanban' ? <><HiOutlineListBullet aria-hidden="true" />List</> : <><HiOutlineViewColumns aria-hidden="true" />Board</>}
        </button>
        <button type="button" aria-expanded={showBreakdown} aria-controls={breakdownId} onClick={() => setShowBreakdown(value => !value)}>
          <HiOutlineChartBar aria-hidden="true" />Breakdown
        </button>
      </div>
      <div hidden={!showBreakdown} id={breakdownId}><WorkSummary counts={counts} /></div>
    </>}
  </>
}
