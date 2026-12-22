jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/gemini', () => ({ generateContent: jest.fn() }))
jest.mock('@/lib/miraPlanQuota.server', () => ({ getMiraPlanPolicy: jest.fn(async () => ({ limit: 100, period: 'monthly' })) }))
import { getAuthAndDatabase } from '@/lib/auth'
import { generateContent } from '@/lib/gemini'
import { POST } from '@/app/api/ai/mira-chat/route'
import { miraTeamIntent } from '@/lib/miraTeamIntent'
import { advanceMiraTaskBank, mergeMiraTaskPlan, recordMiraTaskOutcome } from '@/lib/miraTaskBank'
import { miraTeamReport } from '@/lib/miraTeamReport.server'
import { liveDesktopRoute } from '@/lib/miraLiveDesktop'

const [projects, performanceRequest, assignments] = [
  "मेरा Projects page open करो।",
  "एक बार Team Performance page open करो और मेरी team के performance summary बताओ मुझे।",
  "मेरी team में, Tech Department में कौन किस-किस task पर काम कर रहा है, बताओ।"
]
const department = 'a'.repeat(24)
let db, user, records
beforeEach(() => {
  jest.clearAllMocks()
  user = { _id: 'login', employeeId: 'lead', isActive: true, role: 'admin' }
  const now = new Date()
  records = {
    users: [user],
    departments: [{ _id: department, name: 'Tech Team', isActive: true }],
    employees: ['lead', 'Dev', 'Sam', 'Other'].map(firstName => ({
      _id: firstName, firstName, status: 'active', department: firstName === 'Other' ? 'other' : department,
    })),
    taskassignees: [
      ['Dev', 'one'], ['Sam', 'one'], ['Dev', 'done'], ['Dev', 'two', 'pending'], ['Dev', 'old', 'rejected'],
      ['Dev', 'archived'], ['Dev', 'removed', 'accepted', now], ['Other', 'private'],
    ].map(([user, task, assignmentStatus = 'accepted', removedAt]) => ({ user, task, assignmentStatus, removedAt })),
    tasks: ['one', 'done', 'two', 'old', 'archived', 'removed', 'private'].map(_id => ({
      _id, title: 'Task ' + _id, status: ({ done: 'completed', archived: 'archived', two: 'todo' })[_id] || 'in-progress', createdAt: now,
    })),
  }
  db = {
    list: jest.fn(async (collection, { filters = [] } = {}) => ({
      records: (records[collection] || []).filter(row => filters.every(({ field, operator, value }) =>
        operator === 'in' ? value.includes(row[field]) : operator === 'array-contains' ? row[field]?.includes(value) : row[field] === value)),
    })),
    get: jest.fn(async (collection, id) => records[collection]?.find(row => row._id === id)),
    getMany: jest.fn(async (collection, ids) => records[collection]?.filter(row => ids.includes(row._id)) || []),
    create: jest.fn(), replace: jest.fn(), transaction: async fn => fn(db),
  }
  getAuthAndDatabase.mockResolvedValue({ success: true, user, database: db, tenant: { databaseName: 'test' } })
})

const send = async (message, taskBank) => {
  expect(liveDesktopRoute(message)).toBeFalsy()
  const res = await POST(new Request('http://localhost/api/ai/mira-chat', { method: 'POST', body: JSON.stringify({ message, taskBank, clientContext: { desktopComputerAvailable: true } }) }))
  expect(res.status).toBe(200)
  return (await res.json()).response
}

test('mixed Hindi + English commands use the authenticated app without inventing a report', async () => {
  expect((await send(projects)).action).toEqual({ type: 'navigate', page: 'projects' })
  const summary = await send(performanceRequest)
  expect(summary.action?.page).toBe('/dashboard/performance/reports')
  expect(summary.reportVerified).toBe(true)
  expect(summary.teamReport.metrics).toMatchObject({ total: 3, done: 1, progress: 1, review: 0 })
  expect(summary.message).toMatch(/3 में से 1 पूरे \(33%\)/)
  const result = await send(assignments)
  expect(result.teamReport).toMatchObject({ name: 'Tech Team', memberCount: 3, openCount: 2, hindi: true })
  expect(result.teamReport.people.find(p => p.name === 'Dev').tasks).toEqual([
    { title: 'Task one', status: 'in-progress' }, { title: 'Task two', status: 'स्वीकृति बाकी' },
  ])
  expect(JSON.stringify(result.teamReport)).not.toMatch(/Other|private|removed|archived/)
  expect(result.message).toContain('Dev: Task one')
  expect(result.message).toContain('Sam: Task one')
  expect(result.message).toContain('Task two (स्वीकृति बाकी)')
  expect(result.message).not.toMatch(/Other|private|done|removed|old|archived/)
  expect(generateContent).not.toHaveBeenCalled()
})

test('a partial performance report cannot hijack the next read in the same conversation', async () => {
  records.taskassignees.push({ task: 'missing', assignmentStatus: 'accepted', user: 'Sam' })
  const summary = await send(performanceRequest)
  const bank = recordMiraTaskOutcome(mergeMiraTaskPlan(null, summary, performanceRequest),
    { success: false, verified: false, message: summary.message })
  expect(bank.tasks[0].status).toBe('blocked')
  const result = await send(assignments, bank)
  expect(result.action).toBeUndefined()
  expect(result.message).toContain('Dev: Task one')
  expect(result.message).toContain('1 टास्क लिंक')
  expect(advanceMiraTaskBank(bank, assignments).tasks).toEqual([])
  expect(advanceMiraTaskBank(bank, projects).tasks).toEqual([])
  expect((await send(performanceRequest, bank)).message).toContain('3 में से 1 पूरे')
  expect(generateContent).not.toHaveBeenCalled()
})

test.each(['Create a task for my team', 'Do not open Team Performance and summarize it',
  'Email the Tech Department task summary', 'मेरी टीम का task मत दिखाओ', 'Summarize my own tasks',
  'List team tasks for last week', 'Summarize performance for the project'])('defers unrelated or filtered request: %s', text => {
  expect(miraTeamIntent(text)).toBeNull()
})

test('an unknown or ambiguous name never falls back to a company-wide list', async () => {
  records.teams = [{ _id: 'second', teamName: 'Tech', isActive: true }]
  for (const text of [assignments, 'List tasks for Ghost Department']) {
    const response = await send(text)
    expect(response.reportVerified).toBe(false)
    expect(response.teamReport).toBeUndefined()
  }
  expect(db.getMany).not.toHaveBeenCalledWith('tasks', expect.anything())
})

test('refreshes authorization and isolates manager reports before looking up tasks', async () => {
  records.users = [{ ...user, role: 'manager' }]
  records.employees[1].reportsTo = user.employeeId
  expect((await send(performanceRequest)).reportVerified).toBe(false)
  const report = await send('Who is working on what in my team?')
  expect(report.message).toContain('Dev: Task one')
  expect(report.message).not.toMatch(/Sam|Other/)
  records.users[0].isActive = false
  const res = await POST(new Request('http://localhost/api/ai/mira-chat', { method: 'POST', body: JSON.stringify({ message: assignments }) }))
  expect(res.status).toBe(403)
  expect((await res.json()).success).toBe(false)
})

test('empty is distinct from a broken reference and a failed read', async () => {
  const read = () => miraTeamReport(db, user, miraTeamIntent('List tasks for Tech department'))
  records.tasks = []
  expect(await read()).toMatchObject({ verified: false, partial: true, message: expect.stringMatching(/incomplete/i) })
  records.taskassignees = []
  expect(await read()).toMatchObject({ verified: true, message: expect.stringMatching(/No open tasks/) })
  db.list.mockRejectedValueOnce(new Error('private tenant failure'))
  expect(await read()).toMatchObject({ verified: false, message: expect.not.stringContaining('private tenant') })
})

test('unavailable task links do not block the authorized page or inflate the team total', async () => {
  const request = { task: 'missing', assignmentStatus: 'accepted' }
  records.taskassignees.push({ ...request, user: 'Sam' }, { ...request, user: 'Dev' })
  const result = await send(performanceRequest)
  expect(result.action?.page).toBe('/dashboard/performance/reports')
  expect(result.reportVerified).toBe(false)
  expect(result.message).toContain('1 टास्क लिंक')
  expect(result.teamReport.warning).toContain('1 टास्क लिंक')
  expect(result.message).toContain('3 में से 1 पूरे')
  records.users = [{ ...user, role: 'employee' }]
  expect((await send(performanceRequest)).action).toBeUndefined()
})

test('long rosters stop at whole rows and keep the warning and distinct total', async () => {
  for (let i = 0; i < 100; i++) {
    const task = 'extra' + i
    records.tasks.push({ _id: task, title: task + ' (draft); ' + 'x'.repeat(122), status: 'todo' })
    records.taskassignees.push({ task, user: 'Dev', assignmentStatus: 'accepted' })
  }
  const { teamReport, reportVerified, message } = await send(assignments)
  expect(reportVerified).toBe(false)
  expect(teamReport.warning).toContain('छोटी टीम')
  expect(teamReport.openCount).toBe(102)
  const listed = teamReport.people[0].tasks
  expect(listed.length).toBeLessThan(102)
  expect(message.endsWith(listed.at(-1).title + ' (todo)')).toBe(true)
  expect(message.length).toBeLessThanOrEqual(10001 + teamReport.warning.length)
})
