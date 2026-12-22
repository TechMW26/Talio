'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import ProjectTrends from './ProjectTrends'
import styles from './ProjectDelivery.module.css'

const priority = ['critical', 'high', 'medium', 'low']
const colors = {
  todo: '#929bad', 'in-progress': '#559af5', review: '#a18bf4', completed: '#21b895',
  blocked: '#f47878', critical: '#f47878', high: '#efa342', medium: '#559af5', low: '#929bad',
}
const label = key => key.replaceAll('-', ' ').replace(/^./, letter => letter.toUpperCase())
const formatDate = (date, year = false) => new Date(date).toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', year: year ? 'numeric' : undefined,
})
const percent = value => `${Math.max(0, Math.min(100, value))}%`

function Measure({ name, value, detail, color }) {
  if (!Number.isFinite(value)) return null
  return (
    <div>
      <div className={styles.pair}><span>{name}</span><strong>{detail || `${value}%`}</strong></div>
      <div className={styles.track} aria-hidden="true"><div style={{ width: percent(value), backgroundColor: color }} /></div>
    </div>
  )
}

function Variance({ days }) {
  if (!Number.isFinite(days)) return null
  return (
    <strong className={days < 0 ? styles.late : styles.early}>
      {days === 0 ? 'On time' : `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days < 0 ? 'late' : 'early'}`}
    </strong>
  )
}

function Forecast({ project, completionPrediction: forecast, timelineAnalytics: timeline, taskAnalytics: stats, compact, brief }) {
  const variance = forecast?.daysVariance
  if (brief) {
    const progress = timeline?.taskProgress ?? project.completionPercentage
    return (
      <section className={styles.snapshot} aria-label="Completion forecast">
        <div className={styles.pair}>
          {Number.isFinite(progress) && <strong>{percent(progress)} complete</strong>}
          {forecast?.projectedDate && Number.isFinite(variance) &&
            <span>Forecast: <Variance days={variance} /></span>}
        </div>
        {Number.isFinite(progress) && <div className={styles.track} aria-hidden="true">
          <div style={{ width: percent(progress) }} />
        </div>}
        {!forecast?.projectedDate && forecast?.message && <p className={styles.note}>{forecast.message}</p>}
      </section>
    )
  }
  return (
    <section className={styles.forecast} aria-label="Completion forecast">
      <div>
        <div className={styles.heading}>
          <h3>{compact && forecast?.projectedDate ? 'Projected finish' : 'Completion forecast'}</h3>
          {forecast?.status && !(compact && forecast.projectedDate && Number.isFinite(variance)) &&
            <span className={styles.status} data-state={forecast.status}>{label(forecast.status)}</span>}
        </div>
        {forecast?.projectedDate ? (
          <>
            <div className={styles.finish}>
              <time dateTime={forecast.projectedDate}>{formatDate(forecast.projectedDate, true)}</time>
              <Variance days={variance} />
            </div>
            {!compact && forecast.confidence != null && <p className={styles.note}>Forecast confidence <strong>{forecast.confidence}%</strong></p>}
          </>
        ) : <p className={styles.note}>{forecast?.message || 'No forecast available yet.'}</p>}
      </div>
      {stats.total > 0 && <div className={styles.measures}>
        {!compact && <Measure name="Time elapsed" value={timeline?.timeProgress} color="#efa342" />}
        <Measure name="Work complete" value={timeline?.taskProgress ?? project.completionPercentage} color="#21b895" />
        <p className={styles.note}>{stats.statusDistribution.completed || 0} of {stats.total} tasks done{!compact && stats.subtaskStats?.total > 0 && ' · Progress includes milestones'}</p>
      </div>}
      {!compact && <Effort stats={stats} />}
    </section>
  )
}

function Effort({ stats }) {
  const milestones = stats.subtaskStats
  const hours = stats.totalEstimatedHours
  const done = stats.completedEstimatedHours || 0
  if (!(hours > 0 || milestones?.total > 0)) return null
  return (
    <div className={styles.measures}>
        {milestones?.total > 0 && <Measure name="Milestones" value={milestones.percentage}
          detail={`${milestones.completed}/${milestones.total} · ${milestones.percentage}%`} color="#a18bf4" />}
        {hours > 0 && <>
          <Measure name="Estimated work done" value={done / hours * 100}
            detail={`${done}/${hours}h · ${Math.round(done / hours * 100)}%`} color="#559af5" />
          <p className={styles.note}>Total estimate ≈ {Math.ceil(hours / 8)} working {hours <= 8 ? 'day' : 'days'}</p>
        </>}
    </div>
  )
}

function Breakdown({ title, counts, names = {}, total, filter, select, kind, canFilter }) {
  const keys = (kind === 'priority' ? priority : Object.keys(counts)).filter(key => counts[key] > 0)
  if (!keys.length) return null
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      {keys.map(key => {
        const name = names[key] || label(key)
        const active = filter.kind === kind && filter.key === key
        return (
          <button type="button" key={key} className={styles.bar} aria-pressed={active}
            disabled={!canFilter} onClick={() => active ? select('open') : select(kind, key, name)}>
            <span>{name}</span>
            <span className={styles.track} aria-hidden="true">
              <span style={{ width: percent(counts[key] / total * 100), backgroundColor: colors[key] || '#a18bf4' }} />
            </span>
            <strong>{counts[key]}</strong>
          </button>
        )
      })}
    </section>
  )
}

function urgency(task) {
  if (task.status === 'completed') return 4
  if (task.deadline === 'overdue') return 0
  if (task.status === 'blocked') return 1
  return task.deadline === 'soon' ? 2 : 3
}

function MoreDetails({ title, children }) {
  const [opened, setOpened] = useState(false)
  return (
    <details className={styles.details} onToggle={event => setOpened(event.currentTarget.open)}>
      <summary>{title}</summary>
      {opened && <div className={styles.extra}>{children}</div>}
    </details>
  )
}

function TaskFocus({ report, projectId, onTaskClick, compact, brief }) {
  const { taskIndex, statusLabels, data: { taskAnalytics: stats } } = report
  const initialCount = brief ? 2 : compact ? 3 : 4
  const [filter, setFilter] = useState({ kind: compact && !brief ? 'all' : 'open' })
  const [additional, setAdditional] = useState(0)
  const limit = initialCount + additional
  const [opening, setOpening] = useState(null)
  const [error, setError] = useState('')
  const request = useRef(null)
  const results = useRef(null)
  useEffect(() => () => request.current?.abort(), [])

  const rows = useMemo(() => (taskIndex || []).filter(task => {
    if (filter.kind === 'all') return true
    if (filter.kind === 'open') return task.status !== 'completed'
    if (filter.kind === 'overdue' || filter.kind === 'soon') return task.deadline === filter.kind
    return task[filter.kind] === filter.key
  }).sort((a, b) => urgency(a) - urgency(b)
    || (a.dueDate || '9999').localeCompare(b.dueDate || '9999')
    || priority.indexOf(a.priority) - priority.indexOf(b.priority)), [taskIndex, filter])

  function select(kind, key, name) {
    setFilter({ kind, key, name })
    setAdditional(0)
    setError('')
  }

  // Resolve the full record on demand, even when the board is on another month.
  async function openTask(id) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setOpening(id)
    setError('')
    try {
      const response = await fetch(`/api/projects/${projectId}/tasks/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
        signal: controller.signal,
      })
      const result = await response.json()
      if (!response.ok || !result.success || result.data?._id !== id) throw new Error()
      if (!controller.signal.aborted) onTaskClick(result.data)
    } catch {
      if (!controller.signal.aborted) setError('Could not open this task. Select it again to retry.')
    } finally {
      request.current = null
      setOpening(null)
    }
  }

  const groups = [
    ['open', 'Open', stats.total - (stats.statusDistribution.completed || 0)],
    ['overdue', 'Overdue', stats.overdueCount || 0],
    ['soon', 'Due soon', stats.dueSoonCount || 0],
    ['all', 'All', stats.total],
  ]
  function drillDown(...selection) {
    select(...selection)
    // On a stacked layout the list may be entirely above the tapped bar.
    if (results.current?.getBoundingClientRect().top < 0) {
      results.current.focus({ preventScroll: true })
      results.current.scrollIntoView({ block: 'start' })
    }
  }

  const breakdown = { total: stats.total, filter, select: drillDown, canFilter: Boolean(taskIndex) }
  const distributions = (
    <div className={styles.breakdown}>
      <Breakdown {...breakdown} title="Status" kind="status" counts={stats.statusDistribution} names={statusLabels} />
      <Breakdown {...breakdown} title="Priority" kind="priority" counts={stats.priorityDistribution} />
    </div>
  )
  return (
    <div className={styles.focus}>
      <section ref={results} className={styles.list} tabIndex={-1} aria-label="Project tasks">
        {brief ? <h3>Up next</h3> : compact ? (
          <div className={styles.taskHeader}>
            <h3>Tasks</h3>
            <select aria-label="Filter tasks" value={filter.kind} disabled={!taskIndex}
              onChange={event => select(event.target.value)}>
              {filter.name && <option value={filter.kind}>{filter.name} ({rows.length})</option>}
              {groups.map(([key, name, count]) => <option key={key} value={key}>{name} ({count})</option>)}
            </select>
          </div>
        ) : <div className={styles.filters} role="group" aria-label="Filter tasks">
          {groups.map(([key, name, count]) => (
            <button key={key} type="button" aria-pressed={filter.kind === key} disabled={!taskIndex}
              title={key === 'soon' ? 'Due within three days' : undefined}
              onClick={() => select(key)}>{name} <strong>{count}</strong></button>
          ))}
          {filter.name && <button type="button" className={styles.clear} onClick={() => select('open')}>{filter.name} · Clear</button>}
        </div>}
        {error && <p role="alert" className={styles.late}>{error}</p>}
        <div aria-live="polite">
          {!rows.length && <p className={styles.note}>
            {!taskIndex ? 'Open the Tasks tab for task details.' : filter.kind === 'open' ? 'All tasks complete.' : 'No matching tasks.'}
          </p>}
          {rows.slice(0, limit).map(task => (
            <button key={task._id} type="button" className={styles.row} onClick={() => openTask(task._id)}
              disabled={Boolean(opening) || !onTaskClick} aria-busy={opening === task._id}>
              <span>
                <strong>{task.title}</strong>
                <span className={styles.meta}>
                  {compact ? task.owner || 'Unassigned' :
                    [task.owner || 'Unassigned', statusLabels?.[task.status] || label(task.status), task.priority && label(task.priority)].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className={task.deadline === 'overdue' ? styles.late : styles.meta}>
                {opening === task._id ? 'Opening…' : task.status === 'completed' ? 'Done' :
                  task.dueDate ? <>
                    {task.deadline === 'overdue' && <span className={styles.overdue}>Overdue</span>}
                    <time dateTime={task.dueDate}>{formatDate(task.dueDate)}</time>
                  </> : 'No deadline'}
              </span>
            </button>
          ))}
        </div>
        {!brief && rows.length > initialCount && <button type="button" className={styles.more}
          onClick={() => setAdditional(limit < rows.length ? additional + 8 : 0)}>
          {limit < rows.length ? `Show more (${rows.length - limit} left)` : 'Show fewer'}
        </button>}
      </section>
      {!brief && (compact ? <MoreDetails title="Status & priority">{distributions}</MoreDetails> : distributions)}
    </div>
  )
}

export default function ProjectDelivery({ report, projectId, onTaskClick, compact, onOpenInsights }) {
  const { taskAnalytics: stats, timelineAnalytics: timeline, completionPrediction: forecast } = report.data
  const brief = Boolean(onOpenInsights && stats.total > 0)
  const hasOpenTasks = stats.total > (stats.statusDistribution.completed || 0)
  const trends = (
    <ProjectTrends data={stats.dailyProgress || []} burndown={stats.burndownData || []}
      velocity={timeline?.velocity} averageDays={stats.statusDistribution.completed ? stats.avgCompletionTime : null} />
  )
  return (
    <div className={styles.delivery} data-compact={compact || undefined} data-brief={brief || undefined}>
      <Forecast {...report.data} compact={compact} brief={brief} />
      {stats.total > 0 && (!brief || hasOpenTasks) && (
        <TaskFocus key={brief ? 'preview' : 'list'} report={report} projectId={projectId}
          onTaskClick={onTaskClick} compact={compact} brief={brief} />
      )}
      {brief ? <button type="button" className={styles.more} onClick={onOpenInsights}>
        View all tasks & insights
      </button> : stats.total > 0 && <>
        {compact && <MoreDetails title="Progress details">
          {forecast?.projectedDate && forecast.confidence != null &&
            <div className={styles.pair}>Forecast confidence <strong>{forecast.confidence}%</strong></div>}
          <Measure name="Time elapsed" value={timeline?.timeProgress} color="#efa342" />
          <Effort stats={stats} />
          {stats.subtaskStats?.total > 0 && <p className={styles.note}>Work progress includes completed milestones.</p>}
        </MoreDetails>}
        {compact ? <MoreDetails title="Task trends">{trends}</MoreDetails> : trends}
      </>}
    </div>
  )
}
