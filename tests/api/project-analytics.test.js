import { after } from 'next/server'
import { GET, POST } from '@/app/api/projects/[projectId]/analytics/route'
import { generateSmartContent, saveContext } from '@/lib/promptEngine'
import { projectContext } from '@/lib/projectCollaboration.server'
import { projectRows } from '@/lib/projects.server'

jest.mock('@/lib/projectCollaboration.server', () => ({ projectContext: jest.fn() }))
jest.mock('@/lib/projects.server', () => ({
  projectRows: jest.fn(),
  projectFilter: (key, value) => ({ key, value }),
  populateTask: (_, row) => row,
  populateProject: (_, row) => row,
}))
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: jest.fn() }))
jest.mock('@/lib/promptEngine', () => ({ generateSmartContent: jest.fn(), saveContext: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))

afterEach(() => jest.useRealTimers())

describe('Smart insights', () => {
  const database = { mutate: jest.fn() }
  const project = { _id: 'p', startDate: '2026-12-01', endDate: '2026-12-30', completionPercentage: 67 }
  const analyticsData = {
    project, memberAnalytics: [],
    taskAnalytics: { total: 3, overdueCount: 2, statusDistribution: { completed: 1, blocked: 1 } },
    completionPrediction: { status: 'delayed', projectedDate: '2027-01-21', daysVariance: -22 }
  }
  const generate = () => POST(new Request('https://example.org/api/projects/p/analytics', {
    method: 'POST', body: JSON.stringify({ analyticsData })
  }), { params: { projectId: 'p' } })

  beforeEach(() => {
    jest.clearAllMocks()
    projectContext.mockResolvedValue({ project, database, auth: { user: { _id: 'u' }, tenant: { databaseName: 'tenant' } } })
  })

  test('uses a single fast, bounded generation and defers history until after the response', async () => {
    generateSmartContent.mockResolvedValueOnce(JSON.stringify({ healthScore: 48, oneLineVerdict: 'Two overdue tasks.' }))
    const result = await generate()
    expect(await result.json()).toMatchObject({ source: 'ai', insights: { healthScore: 48 } })
    expect(generateSmartContent).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      useCase: 'json', timeoutMs: 18000, maxAttempts: 1, thinking: false, skipSaveContext: true
    }))
    expect(database.mutate).not.toHaveBeenCalled()
    await after.mock.calls[0][0]()
    expect(saveContext).toHaveBeenCalledTimes(1)
    expect(database.mutate).toHaveBeenCalledWith('projects', 'p', expect.any(Function))
  })

  test('aborts a stalled provider at 18s and returns the project summary without a retry', async () => {
    jest.useFakeTimers()
    const env = process.env
    process.env = { ...env, DEEPSEEK_API_KEY: 'fixture' }
    const provider = jest.spyOn(global, 'fetch').mockImplementation((url, { signal }) =>
      new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
    try {
      generateSmartContent.mockImplementationOnce(jest.requireActual('@/lib/promptEngine').generateSmartContent)
      const pending = generate()
      await jest.advanceTimersByTimeAsync(17999)
      const signal = provider.mock.calls[0][1].signal
      expect(signal.aborted).toBe(false)
      await jest.advanceTimersByTimeAsync(1)
      expect(signal.aborted).toBe(true)
      expect(await (await pending).json()).toMatchObject({ source: 'rules', success: true })
      expect(provider).toHaveBeenCalledTimes(1)
      expect(after).not.toHaveBeenCalled()
    } finally {
      process.env = env
      provider.mockRestore()
    }
  })

  test('returns facts without writing AI history on invalid output', async () => {
    generateSmartContent.mockResolvedValueOnce('{}')
    const result = await generate()
    expect(result.status).toBe(200)
    const data = await result.json()
    expect(data.source).toBe('rules')
    expect(data.insights.summary).toContain('22 days late')
    expect(data.insights.recommendations[0]).toContain('2 overdue tasks')
    expect(data.insights).not.toHaveProperty('healthScore')
    expect(after).not.toHaveBeenCalled()
    expect(generateSmartContent).toHaveBeenCalledTimes(1)
  })

  test('does not generate or disclose fallback data when project access is denied', async () => {
    projectContext.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }))
    const result = await generate()
    expect(result.status).toBe(403)
    expect(await result.json()).not.toHaveProperty('insights')
    expect(generateSmartContent).not.toHaveBeenCalled()
  })
})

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
