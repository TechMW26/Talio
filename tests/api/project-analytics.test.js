import { GET } from '@/app/api/projects/[projectId]/analytics/route'
import { projectContext } from '@/lib/projectCollaboration.server'
import { projectRows } from '@/lib/projects.server'

jest.mock('@/lib/projectCollaboration.server', () => ({ projectContext: jest.fn() }))
jest.mock('@/lib/projects.server', () => ({
  projectRows: jest.fn(),
  projectFilter: (key, value) => ({ key, value }),
  populateTask: (_, row) => row,
  populateProject: (_, row) => row,
}))
jest.mock('@/lib/promptEngine', () => ({}))

afterEach(() => jest.useRealTimers())

test('project insights and drill-downs agree on scope, deadlines, custom statuses and remaining history', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-22T12:00:00Z'))
  const request = new Request('https://example.org/api/projects/p/analytics')
  const project = {
    _id: 'p', name: 'Release', startDate: '2026-12-01', endDate: '2026-12-29', completionPercentage: 33,
    taskStatuses: [{ key: 'qa', label: 'Verification' }],
  }
  const database = {}
  projectContext.mockResolvedValue({ project, database })
  projectRows.mockImplementation(async (_, collection) => collection === 'tasks' ? [
    { _id: '1', title: 'QA pass', status: 'qa', createdAt: '2026-12-19', dueDate: '2026-12-22T08:00:00Z',
      priority: 'high', description: 'Private text', subtasks: [{ completed: true, pendingAcceptance: true }],
      assignees: [{ user: null }, { user: { firstName: 'Sam', lastName: 'Smith' }, assignmentStatus: 'accepted' }] },
    { _id: '2', title: 'Design', status: 'completed', createdAt: '2026-12-19', completedAt: '2026-12-21', dueDate: '2026-12-20' },
    { _id: '3', title: 'Review', status: 'todo', createdAt: '2026-12-22', dueDate: '2026-12-24' },
    { _id: '4', status: 'archived' }, { _id: '5', status: 'todo', deletedAt: '2026-12-22' },
  ] : [])
  const result = await GET(request, { params: { projectId: 'p' } })
  expect(result.status).toBe(200)
  const { taskIndex, data, statusLabels } = await result.json()
  expect(projectContext).toHaveBeenCalledWith(request, 'p', 'view')
  expect(projectRows).toHaveBeenCalledWith(database, 'tasks', [{ key: 'project', value: 'p' }], expect.anything())
  expect(taskIndex).toHaveLength(3)
  expect(taskIndex[0]).toMatchObject({ title: 'QA pass', owner: 'Sam Smith', deadline: 'overdue' })
  expect(taskIndex[0]).not.toHaveProperty('description')
  expect(taskIndex[1].deadline).toBeNull()
  expect(taskIndex[2].deadline).toBe('soon')
  expect(statusLabels.qa).toBe('Verification')
  expect(data.taskAnalytics).toMatchObject({
    total: 3, overdueCount: 1, dueSoonCount: 1, subtaskStats: { total: 1, completed: 0 },
    statusDistribution: { qa: 1, completed: 1, todo: 1 },
  })
  expect(data.taskAnalytics.burndownData.map(row => row.remaining)).toEqual([2, 2, 1, 2])
})
