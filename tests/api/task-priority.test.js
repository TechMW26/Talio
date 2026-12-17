import { getAuthAndDatabase } from '@/lib/auth'
import { createMongoDatabase } from '@/lib/platform/mongoStore.server'
import { getAssignedTasks } from '@/lib/taskFeeds.server'
import { getTeamMemberTasks, TEAM_VIEW_OPTIONS } from '@/lib/teamViews.server'
import { memoryMongoDriver } from '../helpers/mongoDriver'

jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))

const request = query => ({ url: 'http://localhost/tasks?month=11&year=2026&' + query })
const route = { params: { id: 'member' } }

beforeEach(async () => {
  const database = createMongoDatabase({
    ...memoryMongoDriver(), ...TEAM_VIEW_OPTIONS, dataset: 'test-priority', databaseName: 'talio_company_priority',
  })
  getAuthAndDatabase.mockResolvedValue({ success: true, database, user: { role: 'admin', employeeId: 'lead' } })
  await database.create('employees', { _id: 'member', firstName: 'Sam' })
  for (const priority of ['critical', 'high', 'medium', 'low']) {
    await database.create('projects', { _id: priority, name: priority })
    await database.create('tasks', {
      _id: priority, priority, project: priority, createdBy: 'lead', assignedBy: 'lead',
      status: priority === 'low' ? 'review' : 'todo', createdAt: new Date(2026, 11, 12),
    })
    await database.create('taskassignees', { _id: 'a-' + priority, task: priority, user: 'member', assignmentStatus: 'accepted' })
  }
})

test.each(['critical', 'high', 'medium', 'low'])('assigned and team feeds filter %s rows and totals, retaining project choices', async priority => {
  const query = request('priority=' + priority)
  const assigned = await (await getAssignedTasks(query)).json()
  expect(assigned.data?.map(row => row.priority)).toEqual([priority])
  expect(assigned.stats.total).toBe(1)
  expect(assigned.projects).toHaveLength(4)
  const team = await (await getTeamMemberTasks(query, route)).json()
  expect(team.data?.tasks.map(row => row.priority)).toEqual([priority])
  expect(team.data.stats.total).toBe(1)
  expect(team.data.filterOptions.projects).toHaveLength(4)
})

test('priority combines with status and project, and clearing it restores all matches', async () => {
  const assigned = await (await getAssignedTasks(request('priority=low&status=todo'))).json()
  expect(assigned.stats.total).toBe(0)
  const team = await (await getTeamMemberTasks(request('priority=low&projectId=critical'), route)).json()
  expect(team.data.stats.total).toBe(0)
  expect((await (await getAssignedTasks(request('priority=all'))).json()).stats.total).toBe(4)
  expect((await (await getTeamMemberTasks(request(''), route)).json()).data.stats.total).toBe(4)
})

test('a priority query cannot expose a member outside the authorized scope', async () => {
  const response = await getTeamMemberTasks(request('priority=high'), { params: { id: 'missing' } })
  expect(response.status).toBe(403)
})
