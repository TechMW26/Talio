import { useState } from 'react'
import styles from './MiraReport.module.css'

// Only interpret the old server-generated roster format. Unrecognized reports
// (including interrupted results) stay literal, never model-supplied Markdown.
function savedRoster(message) {
  const lines = message.split('\n')
  const warning = /^(Incomplete report:|आंशिक रिपोर्ट:)/.test(lines[0]) ? lines.shift() : ''
  const heading = lines.shift()?.match(/^(.+) · (\d+) (members|सदस्य)$/)
  const count = lines.shift()?.match(/^(\d+) (?:open tasks\. The assignments are listed below\.|खुले टास्क हैं। नाम और टास्क नीचे दिए हैं।)$/)
  if (!heading || !count || !lines.length) return null
  const people = []
  for (const line of lines) {
    const row = line.match(/^- (.+?): (.+)$/)
    if (!row) return null
    const tasks = []
    if (!['No open tasks', 'कोई खुला टास्क नहीं'].includes(row[2])) {
      for (const item of row[2].split(/(?<=\)); /)) {
        const match = item.match(/^(.+) \(([^()]+)\)$/)
        if (!match) return null
        tasks.push({ title: match[1], status: match[2] })
      }
    }
    people.push({ name: row[1], tasks })
  }
  return { name: heading[1], hindi: heading[3] === 'सदस्य', memberCount: +heading[2], openCount: +count[1], warning, people }
}

const statusLabels = new Map([
  ['todo', ['To do', 'करना है', 'neutral']],
  ['in-progress', ['In progress', 'काम जारी', 'blue']],
  ['review', ['In review', 'समीक्षा में', 'purple']],
  ['completed-pending-approval', ['Awaiting approval', 'मंज़ूरी बाकी', 'purple']],
  ['blocked', ['Blocked', 'रुका हुआ', 'red']],
  ['pending acceptance', ['Pending acceptance', 'स्वीकृति बाकी', 'amber']],
  ['स्वीकृति बाकी', ['Pending acceptance', 'स्वीकृति बाकी', 'amber']],
])

function Task({ task, hindi }) {
  const [full, setFull] = useState(false)
  const label = statusLabels.get(task.status)
  return <li className={styles.task}>
    {task.title.length > 48
      ? <button type="button" aria-expanded={full} className={styles.title} onClick={() => setFull(!full)}>
          <span>{full ? task.title : Array.from(task.title).slice(0, 45).join('').replace(/\s+\S{0,12}$/u, '') + '…'}</span>
          <small>{hindi ? (full ? 'कम दिखाएँ' : 'पूरा दिखाएँ') : (full ? 'Less' : 'Full title')}</small>
        </button>
      : <span>{task.title}</span>}
    <span className={styles.badge} data-tone={label?.[2]}>{label ? label[hindi ? 1 : 0] : task.status}</span>
  </li>
}

function Person({ person, hindi, first }) {
  const [all, setAll] = useState(false)
  const { name, tasks } = person
  const count = tasks.length
  const header = <>
    <strong>{name}</strong>
    <span>{count} {hindi ? 'टास्क' : count === 1 ? 'task' : 'tasks'}</span>
  </>
  if (!count) return <div className={styles.empty}>{header}</div>
  return <details className={styles.person} open={first}>
    <summary>{header}</summary>
    <ul className={styles.tasks}>
      {tasks.slice(0, all ? count : 2).map((task, i) => <Task key={i} task={task} hindi={hindi} />)}
    </ul>
    {count > 2 && <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
      {hindi ? (all ? 'कम दिखाएँ' : (count - 2) + ' और टास्क') : (all ? 'Show fewer tasks' : 'Show ' + (count - 2) + ' more')}
    </button>}
  </details>
}

function Performance({ metrics: m, hindi }) {
  const stats = [
    [hindi ? 'पूरे' : 'Completed', m.done + '/' + m.total],
    [hindi ? 'पूर्णता' : 'Completion', m.total ? Math.round(100 * m.done / m.total) + '%' : '—'],
    [hindi ? 'काम जारी' : 'In progress', m.progress],
    [hindi ? 'समीक्षा में' : 'In review', m.review],
    [hindi ? 'रुके हुए' : 'Blocked', m.blocked],
    [hindi ? 'समय सीमा पार' : 'Overdue', m.overdue],
  ]
  return <>
    <div className={styles.period}>{m.start} – {m.end}</div>
    <dl className={styles.stats}>{stats.map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </>
}

function valid(report) {
  if (!report || typeof report.name !== 'string' || !Number.isInteger(report.memberCount) ||
      (report.warning != null && typeof report.warning !== 'string')) return false
  const { metrics, people } = report
  if (metrics && (typeof metrics.start !== 'string' || typeof metrics.end !== 'string' ||
      !['done', 'total', 'review', 'progress', 'blocked', 'overdue'].every(key => Number.isInteger(metrics[key])))) return false
  if (people == null) return Boolean(metrics)
  return Number.isInteger(report.openCount) && Array.isArray(people) && people.every(person =>
    typeof person?.name === 'string' && Array.isArray(person.tasks) && person.tasks.every(task =>
      typeof task?.title === 'string' && typeof task.status === 'string'))
}

export default function MiraReport({ data }) {
  const [all, setAll] = useState(false)
  const message = typeof data.message === 'string' ? data.message : ''
  const report = data.teamReport ?? savedRoster(message)
  if (!valid(report)) return <div className={styles.note}>{message}</div>
  const { name, memberCount, openCount, people, metrics, hindi, warning } = report
  return <section className={styles.report} aria-label={name} lang={hindi ? 'hi' : 'en'}>
    <div className={styles.heading}>
      <div><strong>{name}</strong><div>{memberCount} {hindi ? 'सदस्य' : memberCount === 1 ? 'member' : 'members'}</div></div>
      {people && <span>{openCount} {hindi ? 'खुले टास्क' : openCount === 1 ? 'open task' : 'open tasks'}</span>}
    </div>
    {warning && <div className={styles.warning}>{warning}</div>}
    {data.reportNavigationError && <div className={styles.warning}>{String(data.reportNavigationError)}</div>}
    {metrics && <Performance metrics={metrics} hindi={hindi} />}
    {people?.slice(0, all ? people.length : 4).map((person, i) =>
      <Person key={i} person={person} hindi={hindi} first={i === 0} />)}
    {people?.length > 4 && <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
      {hindi ? (all ? 'कम सदस्य दिखाएँ' : 'सभी ' + people.length + ' सदस्य दिखाएँ')
        : (all ? 'Show fewer members' : 'Show all ' + people.length + ' members')}
    </button>}
  </section>
}
