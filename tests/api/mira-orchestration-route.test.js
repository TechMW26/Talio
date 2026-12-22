jest.mock('@/lib/auth', () => ({ getAuthAndDatabase: jest.fn() }))
jest.mock('@/lib/security/rateLimiter', () => ({ rateLimit: jest.fn(async () => ({ allowed: true })) }))
jest.mock('@/lib/miraVoiceAgent.server', () => ({ verifyMiraBridgeCredential: jest.fn(async () => ({ userId: 'A', jti: 'call', databaseName: 'test-orchestration', authVersion: 0, tokenId: 'live' })) }))
import { rateLimit } from '@/lib/security/rateLimiter'
// Orchestration uses an in-memory tenant, never a live company's plan lookup.
jest.mock('@/lib/miraPlanQuota.server', () => ({ getMiraPlanPolicy: jest.fn(async () => ({ limit: 100, period: 'monthly' })) }))
jest.mock('@/lib/gemini', () => ({ generateContent: jest.fn() }))
jest.mock('@/lib/ai/aiProviderManager', () => ({ streamContent: jest.fn() }))
jest.mock('@/lib/miraRetrieval.server', () => ({ planMiraRetrieval: jest.fn(async () => ({ kind: 'none' })), MIRA_RETRIEVAL_POLICY: '' }))
import { getAuthAndDatabase } from '@/lib/auth'
import { generateContent } from '@/lib/gemini'
import { planMiraRetrieval } from '@/lib/miraRetrieval.server'
import { POST } from '@/app/api/ai/mira-chat/route'
import { recordMiraTaskOutcome } from '@/lib/miraTaskBank'

let database
beforeEach(() => {
  jest.clearAllMocks()
  const user = { _id: 'A', employeeId: 'emp-A', role: 'employee', isActive: true, tokenId: 'live' }
  database = { get: jest.fn(async c => c === 'users' ? user : null), create: jest.fn(), replace: jest.fn(), list: jest.fn(async () => ({ records: [] })) }
  database.transaction = async fn => fn(database)
  getAuthAndDatabase.mockResolvedValue({ success: true, user, database, tenant: { databaseName: 'test-orchestration' } })
})
const run = async (message, generated, taskBank, conversationHistory = [], screen = {}) => {
  generateContent.mockResolvedValue(JSON.stringify(generated))
  const response = await POST(new Request('https://app.talio.in/api/ai/mira-chat', { method: 'POST', body: JSON.stringify({ message, taskBank, conversationHistory, clientContext: { desktopComputerAvailable: true, ...screen } }) }))
  expect(response.status).toBe(200)
  return (await response.json()).response
}

const liveCommand = (message, overrides) => POST(new Request('https://app.talio.in/api/ai/mira-chat', {
  method: 'POST', body: JSON.stringify({ message, inputMode: 'voice', clientContext: { desktopComputerAvailable: true },
    voiceHandoff: { bridgeCredential: 'fixture', turn: 1, directDesktop: true }, ...overrides }),
}))

test('a real live link grounds a navigation template; swapping the ID or inventing one fails closed', async () => {
  const id = 'b'.repeat(24)
  const ui = { controls: [{ id: 'ui-91', role: 'button', label: 'Ticket 17', executable: true, href: '/dashboard/helpdesk/' + id }] }
  const action = { type: 'navigate', page: '/dashboard/helpdesk/[id]', id }
  const result = await run('Show me ticket 17 in Talio helpdesk', { message: '', action }, null, [], { ui })
  expect(result.action).toEqual({ type: 'navigate', page: ui.controls[0].href })
  const wrong = await run('Show me ticket 17 in Talio helpdesk', { message: 'Ticket opened.', action: { ...action, id: 'e'.repeat(24) } }, null, [], { ui })
  expect(wrong.action).toBeUndefined()
  expect(wrong.message).not.toContain('Ticket opened.')
  expect(wrong.taskBank.tasks[0].status).toBe('blocked')
})

test('a single page receipt cannot stand in for an entire compound command', async () => {
  const result = await run('Open projects and summarize the milestones', {
    action: { type: 'navigate', page: 'projects' }, message: 'Everything is done.', reportVerified: true,
  })
  expect(generateContent).toHaveBeenCalledTimes(2)
  expect(result.reportVerified).toBe(false)
  expect(result.message).toContain('could not verify')
})

test('explicit internal route commands bypass desktop and do not need a generation', async () => {
  const page = '/dashboard/projects/' + 'a'.repeat(24) + '?tab=members'
  expect((await run('Open ' + page, {})).action).toEqual({ type: 'navigate', page })
  expect(generateContent).not.toHaveBeenCalled()
})

test('live desktop voice authorizes, charges and consumes exactly one turn in the chat request', async () => {
  const message = 'Open Calculator and enter 5'
  const response = await liveCommand(message)
  const data = await response.json()
  expect(data.response.action).toEqual({ type: 'desktop_task', goal: message })
  expect(data.tokens).toMatchObject({ tokensUsed: 1, talioUsage: { voice: 1, chat: 0 } })
  const usage = database.create.mock.calls[0][1]
  expect(usage.voiceChatClaims).toEqual(usage.voiceTurnKeys)
  database.list.mockResolvedValue({ records: [usage] })
  expect((await liveCommand(message)).status).toBe(409)
  expect(generateContent).not.toHaveBeenCalled()
  expect(database.create).toHaveBeenCalledTimes(1)
  expect(database.replace).not.toHaveBeenCalled()
})

test.each(['Do not open Calculator', 'Open Calculator then stop', 'Open camera', 'Open Notes and send this', 'Open Notes and schedule a meeting', 'What is on my laptop?'])('forged direct turn cannot bypass routing: %s', async message => {
  expect((await liveCommand(message)).status).toBe(400)
  expect(database.create).not.toHaveBeenCalled()
})

test('live desktop path requires a desktop, valid session and gateway capacity', async () => {
  expect((await liveCommand('Next tab', { clientContext: {} })).status).toBe(400)
  expect((await liveCommand('Next tab', { voiceHandoff: { directDesktop: true } })).status).toBe(403)
  rateLimit.mockResolvedValueOnce({ allowed: false })
  expect((await liveCommand('Next tab')).status).toBe(429)
  expect(database.create).not.toHaveBeenCalled()
})

test.each(['Next tab', 'मीरा, नीचे स्क्रॉल करो।', 'Focus the search field'])('direct desktop command avoids a chat planning turn: %s', async goal => {
  const result = await run(goal, {})
  expect(result.action).toEqual({ type: 'desktop_task', goal })
  expect(generateContent).not.toHaveBeenCalled()
  expect(database.create).toHaveBeenCalledWith('miratokenusages', expect.objectContaining({ tokensUsed: 1 }))
})

test('public research is a real prerequisite and verified evidence reaches the dependent decision', async () => {
  const tasks = [
    { id: 'research', request: 'Search the internet for NASA Artemis updates', dependsOn: [], action: { type: 'search_internet', fields: { query: 'NASA Artemis updates' } } },
    { id: 'notes', request: 'Create a task with the verified Artemis update', dependsOn: ['research'], action: { type: 'create_task', fields: {} } },
  ]
  const first = await run('Search the internet for NASA Artemis updates and create a task with the verified update', { message: '', taskId: 'research', taskPlan: tasks, action: tasks[0].action })
  expect(first.action).toEqual(tasks[0].action)
  expect(first.taskBank.tasks.map(task => task.id)).toEqual(['research', 'notes'])
  expect(first.taskBank.tasks[1].dependsOn).toEqual(['research'])
  expect(planMiraRetrieval).not.toHaveBeenCalled()
  const evidence = 'NASA official update: Artemis systems test completed. Source: https://www.nasa.gov/artemis/'
  const completed = recordMiraTaskOutcome(first.taskBank, { success: true, message: evidence })
  const second = await run(tasks[1].request, { message: '', taskId: 'notes', action: { type: 'create_task', fields: { title: 'Review Artemis systems test', description: evidence } } }, completed,
    [{ role: 'user', content: 'Research Artemis and create a task' }, { role: 'assistant', content: evidence }])
  expect(second.action.type).toBe('create_task')
  expect(second.taskBank.tasks[0].status).toBe('completed')
  expect(second.taskBank.tasks[1].id).toBe('notes')
  const system = generateContent.mock.calls.at(-1)[1]
  expect(system).toContain('https://www.nasa.gov/artemis/')
  expect(system).toContain('"activeTaskId":"notes"')
  expect(database.list.mock.calls.every(([collection]) => collection === 'miratokenusages')).toBe(true)
})

test('a desktop step receives only its assigned goal, not the whole mixed request', async () => {
  const response = await run('Open Calculator and remind me to review the answer in 20 minutes', {
    message: '', taskId: 'calc', action: { type: 'desktop_task' }, taskPlan: [
      { id: 'calc', request: 'Open Calculator', dependsOn: [], action: { type: 'desktop_task' } },
      { id: 'remind', request: 'Remind me to review the answer in 20 minutes', dependsOn: ['calc'], action: { type: 'schedule_reminder', fields: {} } },
    ],
  })
  expect(response.action).toEqual({ type: 'desktop_task', goal: 'Open Calculator' })
  expect(response.taskBank.tasks).toHaveLength(2)
})

test.each([
  [{ id: 'one', dependsOn: ['missing'] }],
  [{ id: 'one', dependsOn: [42] }],
].map(tasks => [tasks]))('malformed model dependencies cannot emit an executable action', async tasks => {
  const response = await run('Create a task and remind me about it', { message: '', action: { type: 'create_task', fields: { title: 'Unsafe plan' } }, taskPlan: tasks.map(task => ({ ...task, request: 'Create task', action: { type: 'create_task', fields: { title: 'Unsafe plan' } } })) })
  expect(response.action).toBeUndefined()
  expect(response.taskBank.tasks.every(task => task.status === 'blocked')).toBe(true)
  expect(response.message).toContain('nothing from this step was executed')
})

test('a dependent cannot execute when every prerequisite is blocked', async () => {
  const bank = { tasks: [
    { id: 'create', request: 'Create notes', dependsOn: ['lookup'], action: { type: 'create_task', fields: { title: 'Notes' } }, status: 'pending' },
    { id: 'lookup', request: 'Find the source', dependsOn: [], action: { type: 'search_internet', fields: { query: 'NASA Artemis' } }, status: 'blocked' },
  ] }
  const response = await run('Continue', { message: '', taskId: 'create', action: bank.tasks[0].action }, bank)
  expect(response.action).toBeUndefined()
})

test('same-type task decisions cannot silently overwrite another node or use its ID', async () => {
  const bank = { tasks: [
    { id: 'a', request: 'Create task A', dependsOn: [], action: { type: 'create_task', fields: { title: 'Task A' } }, status: 'pending' },
    { id: 'b', request: 'Create task B', dependsOn: ['a'], action: { type: 'create_task', fields: { title: 'Task B' } }, status: 'pending' },
  ] }
  const wrongFields = await run('Continue', { message: '', taskId: 'a', action: bank.tasks[1].action }, bank)
  expect(wrongFields.action).toBeUndefined()
  expect(wrongFields.taskBank.tasks[0].action.fields.title).toBe('Task A')
  const wrongId = await run('Continue', { message: '', taskId: 'b', action: bank.tasks[0].action }, bank)
  expect(wrongId.action).toBeUndefined()
})

test('a dependent create task resolves only the project ID from its completed creation receipt', async () => {
  const id = 'a'.repeat(24), bank = { tasks: [
    { id: 'project', request: 'Create Launch', dependsOn: [], status: 'completed', action: { type: 'create_project', fields: { name: 'Launch' } }, reference: { resource: { page: 'projects', id } } },
    { id: 'task', request: 'Create a Draft task in Launch', dependsOn: ['project'], status: 'pending', action: { type: 'create_task', fields: { title: 'Draft', project: 'Launch' } } },
  ] }
  const response = await run('Create a Draft task in Launch', { message: '', taskId: 'task', action: { type: 'create_task', fields: { title: 'Draft', project: `project:${id}` } } }, bank)
  expect(response.action.fields.project).toBe(`project:${id}`)
  expect(response.taskBank.tasks[1].action.fields.project).toBe(`project:${id}`)
})

test('a new desktop operation inside an existing plan preserves completed receipts and remaining work', async () => {
  const bank = { tasks: [
    { id: 'source', request: 'Research a public topic', dependsOn: [], action: { type: 'search_internet', fields: { query: 'NASA' } }, status: 'completed', result: 'Official source found' },
    { id: 'screen', request: 'Put the result into TextEdit', dependsOn: ['source'], action: { type: 'desktop_task' }, status: 'pending' },
    { id: 'reminder', request: 'Remind me later', dependsOn: ['screen'], action: { type: 'schedule_reminder', fields: {} }, status: 'pending' },
  ] }
  const response = await run('Put the result into TextEdit', { message: '', taskId: 'screen', action: { type: 'desktop_task', continuation: 'new' } }, bank)
  expect(response.action.type).toBe('desktop_task')
  expect(response.taskBank.tasks.map(task => task.id)).toEqual(['source', 'screen', 'reminder'])
  expect(response.taskBank.tasks[0].status).toBe('completed')
})

test('a model-selected genuinely new goal replaces the old graph without importing its recipients', async () => {
  const bank = { tasks: [
    { id: 'old', request: 'Send the draft to Bob', dependsOn: [], action: { type: 'send_message', fields: { recipient: 'Bob', content: 'Old draft' } }, status: 'blocked', uncertain: true },
    { id: 'later', request: 'Remind me about Bob', dependsOn: ['old'], action: { type: 'schedule_reminder', fields: {} }, status: 'pending' },
  ] }
  const response = await run('I made a new drawing; please look at the photo I will attach instead', {
    message: 'Please attach the photo.', planMode: 'new', action: null,
  }, bank)
  expect(response.taskBank.tasks).toEqual([])
  expect(JSON.stringify(response.taskBank)).not.toContain('Bob')
})

test('semantic dismissal is never blocked by an old invalid or uncertain plan', async () => {
  const bank = { tasks: [
    { id: 'old', request: 'Send old draft', dependsOn: ['missing'], action: { type: 'send_message', fields: {} }, status: 'blocked', uncertain: true },
  ] }
  const response = await run('We can pick this conversation up another day', { message: 'Talk later.', action: { type: 'dismiss' } }, bank)
  expect(response.action).toEqual({ type: 'dismiss' })
})

test('Hindi employee calendar follow-up repairs a list-only decision inside the same paid turn', async () => {
  const action = { type: 'view_attendance', fields: { employee: 'Test Person', month: '2026-12' } }
  generateContent.mockResolvedValueOnce(JSON.stringify({ message: 'Report opened.', action: { type: 'navigate', page: 'attendance' } }))
  const reply = await run('Attendance report खोल के बताओ उनकी।', { message: '', action }, null, [
    { role: 'user', content: 'How many days was Test Person present?' },
    { role: 'assistant', content: 'Test Person was present for eight days.' },
  ])
  expect(reply.action).toEqual(action)
  expect(generateContent).toHaveBeenCalledTimes(2)
  expect(database.create).toHaveBeenCalledTimes(1)
})
test('a failed decision cannot announce that a report opened', async () => {
  const reply = await run('Open their attendance report', { message: 'I opened the report.' })
  expect(reply.action).toBeUndefined()
  expect(reply.message).toContain('could not open')
})
test('a Hindi dated gallery and its immediate retry use the same read-only target, not the screen', async () => {
  const text = 'मुझे साहिल साहू के 16th दिसंबर 2026 के काम के screenshots दिखाओ।'
  const reply = await run(text, { message: 'Opening screenshots' })
  expect(reply.action).toEqual({ type: 'view_productivity', fields: { employee: 'साहिल साहू', date: '2026-12-16' } })
  const bank = recordMiraTaskOutcome(reply.taskBank, { success: false, message: 'Temporary error' }, reply.taskId)
  const retry = await run('खोल नहीं पाए।', {}, bank, [{ role: 'user', content: text }, { role: 'assistant', content: 'Temporary error' }])
  expect(retry.action).toEqual(reply.action)
  expect(generateContent).not.toHaveBeenCalled()
})
test('a plan-only omission is corrected without promoting a proposed write or dropping later work', async () => {
  const plan = [
    { id: 'a', request: 'Open Calculator', action: { type: 'desktop_task' } },
    { id: 'b', request: 'Create task Review', action: { type: 'create_task', fields: { title: 'Review' } } },
  ]
  generateContent.mockResolvedValueOnce(JSON.stringify({ message: 'I will do both.', taskPlan: plan }))
  const reply = await run('Open Calculator and create a task Review', { taskId: 'a', action: plan[0].action })
  expect(reply.action).toEqual({ type: 'desktop_task', goal: 'Open Calculator' })
  expect(reply.taskBank.tasks[1]).toMatchObject({ id: 'b', status: 'pending', dependsOn: ['a'] })
  expect(database.create).toHaveBeenCalledTimes(1)
})

test('a desktop app name does not swallow an employee report and its dependency chain', async () => {
  const action = { type: 'view_attendance', fields: { employee: 'Test Person', month: '2026-12' } }
  const taskPlan = [
    { id: 'report', request: 'Show Test Person’s attendance report', action },
    { id: 'app', request: 'Open Calculator', dependsOn: ['report'], action: { type: 'desktop_task' } },
  ]
  const result = await run('Show Test Person’s attendance report then open Calculator', { message: '', taskId: 'report', action, taskPlan })
  expect(result.action).toEqual(action)
  expect(result.taskBank.tasks[1].dependsOn).toEqual(['report'])
  const bank = recordMiraTaskOutcome(result.taskBank, { success: true, verified: true, message: 'Calendar ready' }, 'report')
  const next = await run('Open Calculator', {}, bank)
  expect(next.action).toEqual({ type: 'desktop_task', goal: 'Open Calculator' })
  expect(next.taskBank.tasks[0].status).toBe('completed')
  expect(generateContent).toHaveBeenCalledTimes(1)
})
