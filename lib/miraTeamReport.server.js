import { freshFinanceActor } from './finance.server'
import { resolveTeamViewScope, teamViewChoices } from './teamViews.server'
import { assertTeamStatisticsAccess, performanceEmployees, scopedPerformanceRecords, filter, idOf } from './performanceStore.server'
import { readFirestoreReferences } from './platform/firestoreQueries.server'
import { getDateKeyInTimezone } from './timezone'

const clean = value => String(value || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 160)
const label = name => clean(name).normalize('NFC').toLowerCase().replace(/\s+(?:team|department|dept|टीम|विभाग|डिपार्टमेंट)$/u, '')
const active = item => item && !item.deletedAt && !item.isDeleted && item.isActive !== false
const failure = message => ({ verified: false, message })

async function teamMembers(database, actor, intent) {
  const { names, hindi } = intent
  const named = names.length > 0
  const scope = await resolveTeamViewScope(database, actor, { organization: named })
  let name = hindi ? 'आपकी टीम' : 'Your team'
  let members = scope.members
  if (named) {
    const { availableDepartments, availableTeams } = await teamViewChoices(database, scope)
    const matches = [...availableDepartments, ...availableTeams].filter(row => active(row) &&
      [row.name, row.code, row.teamName, row.teamCode].some(value => value && label(value) === names[0]))
    if (matches.length !== 1 || names.length !== 1) return failure(hindi
      ? 'एक टीम तय नहीं हुई। कृपया अपनी पहुँच में मौजूद एक विभाग या टीम का पूरा नाम या कोड बताएं।'
      : 'I could not identify one accessible team. Which exact team or department name or code should I use?')
    const group = matches[0]
    name = clean(group.teamName || group.name)
    if (availableTeams.includes(group)) {
      const ids = new Set([...(group.members || []), ...(group.teamLeaders || [])].map(idOf))
      members = members.filter(row => ids.has(idOf(row)))
    } else {
      const heads = new Set([group.head, ...(group.heads || [])].map(idOf))
      members = members.filter(row => heads.has(idOf(row)) || [row.department, ...(row.departments || [])].map(idOf).includes(idOf(group)))
    }
  }
  // "My team" never expands to the full company for an administrator.
  let departmentScoped = false
  if (!named && ['admin', 'hr'].includes(actor.role)) {
    const self = await database.get('employees', scope.employeeId)
    const department = self?.department && await database.get('departments', idOf(self.department))
    if (active(department)) {
      name = clean(department.name)
      members = await performanceEmployees(database, actor, new URLSearchParams({ department: idOf(department) }))
      departmentScoped = true
    }
  }
  if (!named && !members.length && !scope.authorityDepartments.length && !scope.leaderTeams.length) {
    return failure(hindi ? 'आपकी टीम के सदस्य नहीं मिले। कृपया विभाग का नाम बताएं या अपनी पहुँच जाँचें।' : 'I could not verify your team. Name a department or check your team access.')
  }
  members = members.filter(row => active(row) && ['active', 'probation', 'on_leave'].includes(row.status))
  if (intent.performance && !departmentScoped) {
    const allowed = new Set((await performanceEmployees(database, actor)).map(idOf))
    members = members.filter(member => allowed.has(idOf(member)))
  }
  return { name, members }
}

function summary(tasks, today, hindi) {
  const start = today.slice(0, 8) + '01'
  // Match the report's created, due or completed window and count shared tasks once.
  const month = tasks.filter(task => ['createdAt', 'dueDate', 'completedAt'].some(field => {
    if (!task[field] || !Number.isFinite(+new Date(task[field]))) return false
    const day = getDateKeyInTimezone(new Date(task[field]))
    return day >= start && day <= today
  }))
  const count = (...statuses) => month.filter(task => statuses.includes(task.status)).length
  const done = count('completed')
  const rate = month.length ? ' (' + Math.round(done * 100 / month.length) + '%)' : ''
  const progress = count('in-progress'), review = count('review', 'completed-pending-approval'), blocked = count('blocked')
  const overdue = month.filter(task => task.status !== 'completed' && task.dueDate &&
    Number.isFinite(+new Date(task.dueDate)) && getDateKeyInTimezone(new Date(task.dueDate)) < today).length
  const text = hindi
    ? `इस महीने की टास्क रिपोर्ट (${start} – ${today}): ${month.length} में से ${done} पूरे${rate}, ${progress} पर काम जारी, ${review} समीक्षा में, ${blocked} रुके हुए। ${overdue} की समय सीमा निकल गई है।`
    : `Task performance (${start} – ${today}): ${done} of ${month.length} completed${rate}, ${progress} in progress, ${review} in review, ${blocked} blocked. ${overdue} overdue.`
  return { text, metrics: { start, end: today, total: month.length, done, progress, review, blocked, overdue } }
}

function roster(members, assignments, tasks, hindi) {
  const byMember = new Map(members.map(row => [idOf(row), new Map()]))
  for (const assignment of assignments) {
    const task = tasks.get(idOf(assignment.task))
    if (!task || task.status === 'completed') continue
    const pending = assignment.assignmentStatus === 'pending'
    const list = byMember.get(idOf(assignment.user))
    if (pending && list.has(idOf(task))) continue
    const status = pending ? (hindi ? 'स्वीकृति बाकी' : 'pending acceptance') : clean(task.status || 'assigned')
    list.set(idOf(task), { title: clean(task.title) || (hindi ? 'बिना शीर्षक' : 'Untitled task'), status })
  }
  return members.map(member => {
    const person = clean([member.firstName, member.lastName].filter(Boolean).join(' ') || member.employeeCode || 'Team member')
    return { name: person, tasks: [...byMember.get(idOf(member)).values()] }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

// No model-provided IDs, client role or conversation-derived records.
export async function miraTeamReport(database, user, intent, now = new Date()) {
  const { hindi, performance } = intent
  try {
    const actor = await freshFinanceActor(database, user)
    if (!actor.employeeId || idOf(actor.employeeId) !== idOf(user.employeeId)) throw Object.assign(new Error('Access changed'), { status: 403 })
    if (performance) await assertTeamStatisticsAccess(database, actor)
    const group = await teamMembers(database, actor, intent)
    if (!group.members) return group
    const { name, members } = group
    if (!members.length) return failure(name + (hindi ? ': कोई उपलब्ध सदस्य नहीं मिला।' : ': No visible members in this scope.'))
    const allowed = new Set(members.map(idOf))
    const rows = await scopedPerformanceRecords(database, 'taskassignees', members,
      [filter('assignmentStatus', ['pending', 'accepted'], 'in')], { employeeField: 'user' })
    const assignments = rows.filter(row => active(row) && !row.removedAt && allowed.has(idOf(row.user)) &&
      ['pending', 'accepted'].includes(row.assignmentStatus) && row.task)
    const records = await readFirestoreReferences(database, 'tasks', assignments.map(row => idOf(row.task)))
    const tasks = new Map([...records].filter(([, task]) => active(task) && !['archived', 'cancelled', 'deleted'].includes(task.status)))
    const lines = [name + ' · ' + members.length + (hindi ? ' सदस्य' : ' members')]
    // Keep text for older clients, speech, history and copying. Render from
    // typed fields so punctuation inside a task title never creates new rows.
    const teamReport = { name, memberCount: members.length, hindi }
    if (performance) {
      const { text, metrics } = summary([...tasks.values()], getDateKeyInTimezone(now), hindi)
      teamReport.metrics = metrics
      lines.push(text)
    }
    let truncated = false
    if (intent.roster) {
      const count = [...tasks.values()].filter(task => task.status !== 'completed').length
      lines.push(hindi ? count + ' खुले टास्क हैं। नाम और टास्क नीचे दिए हैं।'
        : count + ' open tasks. The assignments are listed below.')
      teamReport.openCount = count
      teamReport.people = []
      // Apply the same receipt budget to both formats, stopping at a whole task.
      let remaining = 10000 - lines.join('\n').length
      for (const person of roster(members, assignments, tasks, hindi)) {
        const prefix = '- ' + person.name + ': '
        remaining -= prefix.length + 1
        const items = person.tasks.map(task => task.title + ' (' + task.status + ')')
        if (!items.length) items.push(hindi ? 'कोई खुला टास्क नहीं' : 'No open tasks')
        const visible = []
        for (const item of items) {
          remaining -= item.length + (visible.length ? 2 : 0)
          if (remaining < 0) { truncated = true; break }
          visible.push(item)
        }
        if (visible.length) {
          lines.push(prefix + visible.join('; '))
          teamReport.people.push({ name: person.name, tasks: person.tasks.slice(0, visible.length) })
        }
        if (truncated) break
      }
    }
    const message = lines.join('\n')
    // Performance Reports counts surviving task documents, not assignment
    // links. Surface missing references separately, without blocking the page
    // or claiming that we saw work for which no task document was returned.
    const missing = new Set(assignments.map(row => idOf(row.task)).filter(id => !records.has(id))).size
    if (missing || truncated) {
      const warnings = []
      if (missing) warnings.push(hindi ? missing + ' टास्क लिंक उपलब्ध नहीं हैं' : missing + ' unavailable task links')
      if (truncated) warnings.push(hindi ? 'पूरी सूची के लिए छोटी टीम चुनें' : 'narrow the team for the full list')
      const warning = (hindi ? 'आंशिक रिपोर्ट: ' : 'Incomplete report: ') + warnings.join(', ') + (hindi ? '।' : '.')
      return { verified: false, partial: true, teamReport: { ...teamReport, warning }, message: warning + '\n' + message }
    }
    return { verified: true, teamReport, message }
  } catch (error) {
    if (error.status === 403) return failure(hindi ? 'आपको यह टीम रिपोर्ट देखने की अनुमति नहीं है।' : 'You do not have access to this team report.')
    return failure(hindi ? 'टीम का डेटा सत्यापित नहीं हो सका। कृपया फिर से कोशिश करें।' : 'I could not verify the team data. Please try again or narrow the team.')
  }
}
