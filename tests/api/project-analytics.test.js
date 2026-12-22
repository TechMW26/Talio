import { after } from 'next/server'
import { GET, POST } from '@/app/api/projects/[projectId]/analytics/route'
import { generateSmartContent, saveContext } from '@/lib/promptEngine'
import { projectContext } from '@/lib/projectCollaboration.server'
import { projectRows, projectRecords } from '@/lib/projects.server'

jest.mock('@/lib/projectCollaboration.server', () => ({ projectContext: jest.fn() }))
jest.mock('@/lib/projects.server', () => ({
  projectRows: jest.fn(),
  projectFilter: (key, value) => ({ key, value }),
  projectRecords: jest.fn(),
  projectId: row => String(row?._id || row),
  employeeSummary: row => row,
  populateProject: (_, row) => row,
}))
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: jest.fn() }))
jest.mock('@/lib/promptEngine', () => ({ generateSmartContent: jest.fn(), saveContext: jest.fn() }))
jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))

afterEach(() => jest.useRealTimers())

describe('Smart insights', () => {
  let saved, tasks
  const database = {
    get: jest.fn(async () => saved),
    transaction: jest.fn(async callback => callback({
      get: database.get,
      create: async (collection, row) => { saved = row },
      replace: async (collection, row) => { saved = row },
    })),
  }
  const project = { _id: 'p', startDate: '2026-12-01', endDate: '2026-12-30', completionPercentage: 67 }
  const analyticsData = {
    project, memberAnalytics: [],
    taskAnalytics: { total: 3, overdueCount: 2, statusDistribution: { completed: 1, blocked: 1 } },
    completionPrediction: { status: 'delayed', projectedDate: '2027-01-21', daysVariance: -22 }
  }
  const report = async () => (await GET(new Request('https://example.org/api/projects/p/analytics'),
    { params: { projectId: 'p' } })).json()
  const generate = (options = {}) => POST(new Request('https://example.org/api/projects/p/analytics', {
    method: 'POST', body: JSON.stringify({ analyticsData, ...options })
  }), { params: { projectId: 'p' } })

  beforeEach(() => {
    jest.clearAllMocks()
    saved = null
    tasks = [
      { _id: '1', status: 'completed' },
      { _id: '2', status: 'review', dueDate: '2020-10-02' },
      { _id: '3', status: 'blocked', dueDate: '2020-10-02' },
    ]
    projectRows.mockImplementation(async (_, collection) => collection === 'tasks' ? tasks : [])
    projectRecords.mockResolvedValue([])
    projectContext.mockResolvedValue({ project, database, auth: { user: { _id: 'u' }, tenant: { databaseName: 'tenant' } } })
  })

  test('uses a single fast, bounded generation and defers history until after the response', async () => {
    generateSmartContent.mockResolvedValueOnce(JSON.stringify({ healthScore: 48, oneLineVerdict: 'Two overdue tasks.' }))
    const result = await generate()
    expect(await result.json()).toMatchObject({ source: 'ai', insights: { healthScore: 48 } })
    expect(generateSmartContent).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      useCase: 'json', maxTokens: 800, timeoutMs: 18000, maxAttempts: 1, thinking: false, skipSaveContext: true
    }))
    expect(saved.saved.insights.healthScore).toBe(48)
    expect(saveContext).not.toHaveBeenCalled()
    await after.mock.calls[0][0]()
    expect(saveContext).toHaveBeenCalledTimes(1)
    expect(database.get).toHaveBeenCalledWith('projectinsights', 'p')
  })

  const answer = value => JSON.stringify({ healthScore: 52, oneLineVerdict: value, immediateActions: [{ action: 'Review now' }] })

  test('returns full saved analysis on GET and POST across time changes, unless manually refreshed', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T09:00:00Z'))
    generateSmartContent.mockResolvedValueOnce(answer('Original')).mockResolvedValueOnce(answer('Updated'))
    const first = await (await generate()).json()
    expect(first.insights.immediateActions[0].action).toBe('Review now')
    jest.setSystemTime(new Date('2026-12-24T12:00:00Z'))
    tasks.reverse()
    expect((await report()).savedInsight.insights).toEqual(first.insights)
    expect(await (await generate()).json()).toEqual(first)
    expect(generateSmartContent).toHaveBeenCalledTimes(1)
    await generate({ refresh: true })
    expect((await report()).savedInsight.insights.oneLineVerdict).toBe('Updated')
    expect(generateSmartContent).toHaveBeenCalledTimes(2)
    expect(after).toHaveBeenCalledTimes(2)
  })

  test('ignores untrusted metrics, invalidates edited tasks and rejects stale revisions before generating', async () => {
    generateSmartContent.mockResolvedValueOnce(answer('Initial')).mockResolvedValueOnce(answer('Revised'))
    const first = await (await generate({ analyticsData: { ...analyticsData, taskAnalytics: { total: 888 } } })).json()
    expect(generateSmartContent.mock.calls[0][0]).toContain('"tasks":3')
    tasks[1].subtasks = [{ title: 'Testing', completed: true }]
    expect((await report()).savedInsight).toBeNull()
    expect((await generate({ version: first.version })).status).toBe(409)
    expect(generateSmartContent).toHaveBeenCalledTimes(1)
    await generate()
    expect((await report()).savedInsight.insights.oneLineVerdict).toBe('Revised')
    projectContext.mockResolvedValueOnce({ database, project: { ...project, endDate: '2027-02-10' } })
    expect((await report()).savedInsight).toBeNull()
    projectRows.mockImplementation(async (_, col) => col === 'tasks' ? tasks : col === 'projectmembers' ? [{ user: 's' }] : [])
    projectRecords.mockResolvedValue([{ _id: 's', firstName: 'Sam' }])
    expect((await report()).savedInsight).toBeNull()
  })

  test('failed manual refresh preserves the previous analysis and releases its lease', async () => {
    generateSmartContent.mockResolvedValueOnce(answer('Good result')).mockResolvedValueOnce('{}')
    await generate()
    expect(await (await generate({ refresh: true })).json()).toMatchObject({ source: 'rules' })
    expect(saved.lease).toBeUndefined()
    expect((await report()).savedInsight.insights.oneLineVerdict).toBe('Good result')
  })

  test('simultaneous requests join one generation', async () => {
    let finish
    generateSmartContent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const first = generate()
    await new Promise(resolve => setImmediate(resolve))
    const second = generate()
    await new Promise(resolve => setImmediate(resolve))
    finish(answer('Shared'))
    expect(await (await first).json()).toEqual(await (await second).json())
    expect(generateSmartContent).toHaveBeenCalledTimes(1)
  })

  test('a late generation cannot overwrite a newer revision', async () => {
    let finish
    generateSmartContent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(answer('Current'))
    const first = generate()
    await new Promise(resolve => setImmediate(resolve))
    tasks[1].status = 'completed'
    await generate()
    finish(answer('Old'))
    expect((await first).status).toBe(409)
    expect((await report()).savedInsight.insights.oneLineVerdict).toBe('Current')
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
    expect(data.insights.summary).toContain('1 of 3 tasks complete')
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

  test('denied viewers cannot read an existing cache or trigger a refresh', async () => {
    generateSmartContent.mockResolvedValueOnce(answer('Private result'))
    await generate()
    database.get.mockClear()
    const denied = Object.assign(new Error('Forbidden'), { status: 403 })
    projectContext.mockRejectedValueOnce(denied).mockRejectedValueOnce(denied)
    const blocked = await report()
    expect(blocked.success).toBe(false)
    expect(blocked).not.toHaveProperty('savedInsight')
    expect((await generate({ refresh: true })).status).toBe(403)
    expect(database.get).not.toHaveBeenCalled()
    expect(generateSmartContent).toHaveBeenCalledTimes(1)
  })

  test('malformed optional fields do not poison the stored result', async () => {
    generateSmartContent.mockResolvedValueOnce(JSON.stringify({
      healthScore: 55, oneLineVerdict: 'Check deadlines', weeklyFocus: { priority1: {} },
      riskRadar: [null, { risk: {} }, { risk: 'Delayed handover' }],
    }))
    await generate()
    const { savedInsight } = await report()
    expect(savedInsight.insights.riskRadar).toEqual([{ risk: 'Delayed handover' }])
    expect(savedInsight.insights).not.toHaveProperty('weeklyFocus')
  })
})

test('project insights and drill-downs agree on scope, deadlines, custom statuses and remaining history', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-22T12:00:00Z'))
  const request = new Request('https://example.org/api/projects/p/analytics')
  const project = {
    _id: 'p', name: 'Release', startDate: '2026-12-01', endDate: '2026-12-29', completionPercentage: 33,
    taskStatuses: [{ key: 'qa', label: 'Verification' }],
  }
  const database = { get: async () => null }
  projectRecords.mockResolvedValue([{ _id: 's', firstName: 'Sam', lastName: 'Smith' }])
  projectContext.mockResolvedValue({ project, database })
  projectRows.mockImplementation(async (_, collection) => collection === 'tasks' ? [
    { _id: '1', title: 'QA pass', status: 'qa', createdAt: '2026-12-19', dueDate: '2026-12-22T08:00:00Z',
      priority: 'high', description: 'Private text', subtasks: [{ completed: true, pendingAcceptance: true }],
      assignees: [{ user: null }, { user: { firstName: 'Sam', lastName: 'Smith' }, assignmentStatus: 'accepted' }] },
    { _id: '2', title: 'Design', status: 'completed', createdAt: '2026-12-19', completedAt: '2026-12-21', dueDate: '2026-12-20' },
    { _id: '3', title: 'Review', status: 'todo', createdAt: '2026-12-22', dueDate: '2026-12-24' },
    { _id: '4', status: 'archived' }, { _id: '5', status: 'todo', deletedAt: '2026-12-22' },
  ] : collection === 'taskassignees' ? [{ task: '1', user: 's', assignmentStatus: 'accepted' }] : [])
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
