'use client'

import { PRIORITY_OPTIONS } from '@/components/projects/PriorityFilter'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { useState } from 'react'
import Link, { useLinkStatus } from 'next/link'
import { differenceInCalendarDays, format } from 'date-fns'
import {
  HiOutlineArrowPath, HiOutlineChevronRight, HiOutlineClock,
  HiOutlineAdjustmentsHorizontal, HiOutlineMagnifyingGlass, HiOutlinePlus, HiOutlineRectangleStack,
} from 'react-icons/hi2'
import {
  Button, Heading1, Heading2, NativeButton, NativeInput, NativeSelect,
  Skeleton, Tab, Tabs,
} from '@/components/ui/fernly'
import FernlyMotion from '@/components/ui/FernlyMotion'
import { DataErrorState } from '@/components/ui/ErrorBoundary'
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import { playNotificationSound, NotificationSoundTypes } from '@/lib/notificationSounds'
import toast from '@/utils/toast'
import styles from './projects.module.css'

const statusLabels = {
  planned: 'Planned', ongoing: 'Ongoing', pending: 'Pending', on_hold: 'On hold',
  completed_pending_approval: 'Awaiting review', completed: 'Completed',
  approved: 'Approved', rejected: 'Rejected', overdue: 'Overdue', archived: 'Archived',
}

function projectTiming(project, today) {
  const end = project.endDate ? new Date(project.endDate) : null
  const date = end && Number.isFinite(end.getTime()) ? end : null
  const days = date ? differenceInCalendarDays(date, today) : null
  const closed = ['completed', 'approved', 'archived'].includes(project.status)
  const reviewing = project.status === 'completed_pending_approval' ||
    (!closed && project.completionPercentage >= 100 && days < 0)
  const overdue = !closed && !reviewing && (days < 0 || project.status === 'overdue')
  let relative = ''
  if (!closed && !reviewing && days !== null) {
    if (days < 0) relative = `${-days} ${days === -1 ? 'day' : 'days'} overdue`
    else if (!overdue) relative = days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `In ${days} days`
  }
  return { date, days, relative, overdue, status: reviewing ? 'completed_pending_approval' : project.status }
}

function projectLeads(project) {
  return (project.projectHeads?.length ? project.projectHeads : [project.projectHead])
    .filter(head => head?.firstName || head?.lastName)
}

const leadName = head => [head.firstName, head.lastName].filter(Boolean).join(' ')
const leadKey = head => String(head._id || head.id || leadName(head))
const dueDates = { today: 'Due today', week: 'Next 7 days', undated: 'No due date' }

function matchesDueDate(days, filter) {
  if (filter === 'today') return days === 0
  if (filter === 'week') return days !== null && days >= 0 && days < 7
  if (filter === 'undated') return days === null
  return true
}

function ProjectLead({ project }) {
  const heads = projectLeads(project)
  const names = heads.map(leadName)
  return (
    <div className={styles.lead} title={names.join(', ')}>
      {names.length > 0 && (
        <ProfileAvatar person={heads[0]} name={names[0]} className={styles.avatar} />
      )}
      <div className={styles.copy}>
        <div className={styles.inline}>
          <span className={styles.truncate}>{names[0] || 'Unassigned'}</span>
          {names.length > 1 && <span className={styles.more}>+{names.length - 1}</span>}
        </div>
        {project.userRole && <div className={styles.detail}>You: {project.userRole.replaceAll('_', ' ')}</div>}
      </div>
    </div>
  )
}

function ProjectProgress({ project }) {
  const percent = Math.max(0, Math.min(Number(project.completionPercentage) || 0, 100))
  const tasks = project.taskStats
  return (
    <div className={styles.progress}>
      <div className={styles.meter}>
        <div className={styles.track} role="progressbar" aria-label="Project progress" aria-valuenow={percent}>
          <div style={{ width: `${percent}%` }} />
        </div>
        <span>{percent}%</span>
      </div>
      {tasks && (
        <div className={styles.detail}>
          {tasks.total ? `${tasks.completed}/${tasks.total} ${tasks.total === 1 ? 'task' : 'tasks'} done` : 'No tasks yet'}
          {tasks.inProgress > 0 && ` · ${tasks.inProgress} in progress`}
        </div>
      )}
    </div>
  )
}

function OpenIndicator() {
  const { pending } = useLinkStatus()
  return pending
    ? <HiOutlineArrowPath className={styles.arrow} role="status" aria-label="Opening project" />
    : <HiOutlineChevronRight className={styles.arrow} aria-hidden="true" />
}

function ProjectRow({ project, timing, respondingTo, onRespond }) {
  const { date, relative, overdue, status } = timing
  const action = respondingTo?.projectId === project._id ? respondingTo.action : null
  return (
    <li className={styles.item}>
      <Link href={`/dashboard/projects/${project._id}`} prefetch={false}
        className={`${styles.columns} ${styles.row}`} aria-labelledby={`project-${project._id}`}>
        <div className={styles.project}>
          <div className={styles.inline}>
            <span id={`project-${project._id}`} className={styles.name} title={project.name}>{project.name}</span>
            {project.statusRequestCount > 0 && (
              <span className={styles.requests} title="Status requests needing attention">
                {project.statusRequestCount}<span className="sr-only"> status requests needing attention</span>
              </span>
            )}
          </div>
          {project.description && <div className={`${styles.detail} ${styles.truncate}`}>{project.description}</div>}
        </div>
        <div className={styles.state}>
          <span className={styles.status} data-status={status}>
            {statusLabels[status] || status?.replaceAll('_', ' ') || 'Not set'}
          </span>
          {project.priority && <span className={styles.priority} data-priority={project.priority}>{project.priority} priority</span>}
        </div>
        <ProjectProgress project={project} />
        <ProjectLead project={project} />
        <div className={styles.due}>
          {date ? <time dateTime={format(date, 'yyyy-MM-dd')}>{format(date, 'MMM d, yyyy')}</time> : 'No due date'}
          {relative && <div className={styles.detail} data-overdue={overdue}>{relative}</div>}
        </div>
        <OpenIndicator />
      </Link>
      {project.userInvitationStatus === 'invited' && (
        <div className={styles.invite} role="group" aria-label={`Invitation to ${project.name}`}>
          <span>Invited to join</span>
          <Button size="sm" color="primary" isDisabled={!!respondingTo} isLoading={action === 'accept'}
            data-response="accept"
            onPress={() => onRespond(project._id, 'accept')}>Accept</Button>
          <Button size="sm" variant="flat" isDisabled={!!respondingTo} isLoading={action === 'reject'}
            data-response="decline"
            onPress={() => onRespond(project._id, 'reject')}>Decline</Button>
        </div>
      )}
    </li>
  )
}

export default function ProjectsPage() {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [onlyOverdue, setOnlyOverdue] = useState(false)
  const [filters, setFilters] = useState({})
  const [expanded, setExpanded] = useState(false)
  const [respondingTo, setRespondingTo] = useState(null)
  const swrKey = `/api/projects?status=${statusFilter}`
  const { data, error, isLoading, isValidating, mutate } = useAuthedSWR(swrKey, {
    refreshInterval: 0,
    revalidateOnFocus: false,
    keepPreviousData: false,
  })

  const invitation = useApiMutation({
    method: 'POST',
    invalidateKeys: [swrKey],
    onError: message => toast.error(message || 'Failed to respond to invitation'),
  })

  async function respond(projectId, action) {
    setRespondingTo({ projectId, action })
    try {
      const result = await invitation.execute(`/api/projects/${projectId}/respond`, { action })
      if (result?.success) {
        toast.success(action === 'accept' ? 'Project invitation accepted!' : 'Project invitation declined')
        playNotificationSound(NotificationSoundTypes.SUCCESS)
      }
    } finally {
      setRespondingTo(null)
    }
  }

  const query = search.trim().toLowerCase()
  const today = new Date()
  const projects = Array.isArray(data?.data) ? data.data : null
  const loadFailed = error || (!isLoading && !projects)
  const allRows = (projects || []).map(project => ({
    project, timing: projectTiming(project, today), leads: projectLeads(project),
  }))
  const statuses = new Map()
  const priorities = new Map(PRIORITY_OPTIONS)
  const leads = new Map()
  for (const { project, timing, leads: heads } of allRows) {
    if (timing.status) statuses.set(timing.status, statusLabels[timing.status] || timing.status.replaceAll('_', ' '))
    if (project.priority) priorities.set(project.priority, project.priority[0].toUpperCase() + project.priority.slice(1))
    if (!heads.length) leads.set('unassigned', 'Unassigned')
    for (const head of heads) leads.set(leadKey(head), leadName(head))
  }
  const fields = [
    ['status', 'Status', statuses],
    ['priority', 'Priority', priorities],
    ['lead', 'Lead', leads],
    ['due', 'Due date', new Map(Object.entries(dueDates))],
  ]
  const filterCount = Object.values(filters).filter(Boolean).length
  const matches = allRows.filter(({ project, timing, leads: heads }) => {
    if (filters.status && timing.status !== filters.status) return false
    if (filters.priority && project.priority !== filters.priority) return false
    if (filters.lead) {
      const assigned = heads.some(head => leadKey(head) === filters.lead)
      if (filters.lead === 'unassigned' ? heads.length > 0 : !assigned) return false
    }
    if (!matchesDueDate(timing.days, filters.due)) return false
    return !query || project.name?.toLowerCase().includes(query) || project.description?.toLowerCase().includes(query)
  })
  const overdue = matches.filter(row => row.timing.overdue)
  const rows = onlyOverdue ? overdue : matches

  function changeFilter(key) {
    setStatusFilter(key)
    setFilters({})
    setExpanded(false)
    setOnlyOverdue(false)
  }

  return (
    <FernlyMotion className={`page-container ${styles.page}`}>
      <div className={styles.header}>
        <div className={styles.title}>
          <Heading1>Projects</Heading1>
          {!isLoading && !loadFailed && <span className={styles.count} aria-live="polite">
            {rows.length}<span className="sr-only"> projects shown</span>
          </span>}
          <BackgroundRefreshIndicator isValidating={isValidating && !isLoading} />
        </div>
        <Button as={Link} href="/dashboard/projects/create" color="primary" className={styles.create}
          startContent={<HiOutlinePlus size={18} aria-hidden="true" />}>Create project</Button>
      </div>

      <div data-dashboard-filters className={styles.filterPanel}>
        <div className={styles.toolbar}>
          <Tabs aria-label="Project status" selectedKey={statusFilter} onSelectionChange={changeFilter}
            classNames={{ base: styles.tabs, tabList: styles.tabList, tab: styles.tab }}>
            <Tab key="active" title="Active" />
            <Tab key="completed" title="Completed" />
            <Tab key="archived" title="Archived" />
          </Tabs>
          <div className={styles.tools}>
            {statusFilter === 'active' && !loadFailed && !isLoading && (
              <NativeButton type="button" aria-pressed={onlyOverdue} className={styles.overdue}
                onClick={() => setOnlyOverdue(value => !value)}>
                <HiOutlineClock size={16} aria-hidden="true" /> Overdue <strong>{overdue.length}</strong>
              </NativeButton>
            )}
            <label className={styles.search}>
              <HiOutlineMagnifyingGlass size={18} aria-hidden="true" />
              <NativeInput type="search" aria-label="Search projects" placeholder="Search"
                value={search} onChange={event => setSearch(event.target.value)} />
            </label>
            <NativeButton type="button" className={styles.toggle} aria-label={`Project filters (${filterCount})`}
              aria-expanded={expanded} aria-controls="project-filters" onClick={() => setExpanded(!expanded)}>
              <HiOutlineAdjustmentsHorizontal size={18} aria-hidden="true" />
              {filterCount > 0 && <strong>{filterCount}</strong>}
            </NativeButton>
          </div>
        </div>
        <div id="project-filters" className={styles.fields} data-expanded={expanded}>
          {fields.map(([key, label, options]) => (
            <NativeSelect key={key} aria-label={`Filter by ${label.toLowerCase()}`} value={filters[key] || ''} disabled={isLoading || !!loadFailed}
              onChange={event => setFilters({ ...filters, [key]: event.target.value })}>
              <option value="">{key === 'priority' ? 'All priorities' : label}</option>
              {filters[key] && !options.has(filters[key]) && <option value={filters[key]}>Unavailable</option>}
              {(key === 'priority' ? [...options] : [...options].sort((a, b) => a[1].localeCompare(b[1]))).map(([value, text]) => (
                <option key={value} value={value}>{text}</option>
              ))}
            </NativeSelect>
          ))}
          {filterCount > 0 && (
            <NativeButton type="button" className={styles.reset} onClick={() => setFilters({})}>
              Reset filters ({filterCount})
            </NativeButton>
          )}
        </div>
      </div>

      <section data-record-grid="" className={styles.directory} aria-label="Project directory">
        {loadFailed ? (
          <DataErrorState message="Failed to load projects" onRetry={() => mutate()} />
        ) : isLoading ? (
          <div role="status" aria-label="Loading projects">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className={styles.placeholder}><Skeleton className="h-5 w-full rounded-lg" /></div>
            ))}
          </div>
        ) : !rows.length ? (
          <div className={styles.empty}>
            <HiOutlineRectangleStack size={32} aria-hidden="true" />
            <Heading2>{query || filterCount ? 'No matching projects' : onlyOverdue ? 'No overdue projects' : `No ${statusFilter} projects`}</Heading2>
            {filterCount ? <Button variant="flat" onPress={() => { setFilters({}); setOnlyOverdue(false); setSearch('') }}>Clear all filters</Button>
              : query ? <Button variant="flat" onPress={() => setSearch('')}>Clear search</Button>
              : onlyOverdue || statusFilter !== 'active'
                ? <Button variant="flat" onPress={() => changeFilter('active')}>Show active projects</Button>
                : <p>Create a project to start tracking work.</p>}
          </div>
        ) : (
          <>
            <div data-record-header="" className={`${styles.columns} ${styles.labels}`} aria-hidden="true">
              <span>Project</span><span>Status</span><span>Progress</span><span>Project lead</span><span>Due date</span>
            </div>
            <ul aria-label="Projects">
              {rows.map(({ project, timing }) => (
                <ProjectRow key={project._id} project={project} timing={timing} respondingTo={respondingTo} onRespond={respond} />
              ))}
            </ul>
          </>
        )}
      </section>
    </FernlyMotion>
  )
}
