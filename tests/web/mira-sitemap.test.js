import { getMiraUiContext, miraDestinationReady, waitForMiraPage } from '@/lib/miraUiAction'
import { miraAppKnowledge } from '@/lib/miraAppMap'
import { miraAppPath, miraRouteTemplate, miraRoutes } from '@/lib/miraAppRoutes'
import { groundedMiraPage, matchMiraRouteCommand, miraNavigationPath } from '@/lib/miraNavigation'
import { sanitizeMiraClientContext } from '@/lib/miraClientContext'

const id = 'a'.repeat(24)
const other = 'b'.repeat(24)
const project = '/dashboard/projects/' + id
const link = href => ({ href, executable: true })
afterEach(() => {
  jest.useRealTimers()
  history.replaceState({}, '', '/')
  document.body.innerHTML = ''
})
test.each(miraRoutes.filter(path => path.includes('[')))('sitemap round trip and ID validation: %s', template => {
  const path = miraNavigationPath(template, id)
  expect(path).toBe(template.replace(/\[\w+\]/, id))
  expect(miraRouteTemplate(path)).toBe(template)
  expect(miraAppPath(template)).toBeNull()
  expect(miraNavigationPath(template, '../admin')).toBeNull()
  expect(groundedMiraPage({ page: template, id }, { ui: { controls: [link(path)] } })).toBe(path)
  expect(groundedMiraPage({ page: template, id: other }, { ui: { controls: [link(path)] } })).toBeNull()
})

test('map includes the actual current template, query types and safe routes only', () => {
  const map = miraAppKnowledge('Show its members', { page: project })
  expect(map).toContain('Current route template: /dashboard/projects/[projectId]')
  expect(map).toContain('/dashboard/projects/[projectId]?tab=')
  expect(map).toContain('/payroll/payslips/[id]')
  expect(map).not.toMatch(/user-passwords|fcm-diagnostic|superadmin|mira\/connect/)
  expect(matchMiraRouteCommand('Open expenseS approvals')).toBe('/dashboard/expenses/approvals')
  expect(matchMiraRouteCommand('Do not open ' + project)).toBeNull()
  for (const value of ['/dashboard/mira/connect', project + '?tab=unknown', project + '/edit?tab=notes',
    project + '?task=' + id + '&tab=tasks', '/dashboard/projects/%2e%2e', '/dashboard/settings?tab=mira&tab=mira']) {
    expect(miraAppPath(value)).toBeNull()
  }
})

test('live link inventory preserves authorized route shapes, not arbitrary URLs or query parameters', () => {
  document.body.innerHTML = '<main><button data-mira-control="navigation" data-mira-href="' + project + '" data-mira-label="Apollo">View</button>' +
    '<a href="/dashboard/settings?tab=mira">Mira</a><a href="/dashboard/settings?secret=secret">Settings</a>' +
    '<a href="https://example.test/dashboard/projects/' + id + '">External</a></main>'
  document.querySelectorAll('a,button').forEach(element => { element.getClientRects = () => [{}] })
  const screen = sanitizeMiraClientContext({ ui: getMiraUiContext() })
  expect(screen.ui.controls.filter(c => c.href).map(c => c.href)).toEqual([project, '/dashboard/settings?tab=mira'])
  expect(groundedMiraPage({ page: project + '?tab=members' }, screen)).toBe(project + '?tab=members')
  expect(groundedMiraPage({ page: project + '?task=' + other }, screen)).toBeNull()
  expect(groundedMiraPage({ page: 'meetings', id }, screen)).toBeNull()
  expect(groundedMiraPage({ page: project }, {}, null, 'Open ' + project)).toBe(project)
  expect(groundedMiraPage({ page: project }, {}, null, 'Open Apollo')).toBeNull()
})

test('only completed resource references can bind a subsequent edit link', () => {
  const task = { status: 'completed', reference: { navigation: { page: 'projects', id } } }
  const resolve = () => groundedMiraPage({ page: '/dashboard/projects/[projectId]/edit', id }, {}, { tasks: [task] })
  expect(resolve()).toBe(project + '/edit')
  task.uncertain = true
  expect(resolve()).toBeNull()
})

test('the URL alone, wrong tab, wrong record or a missing task modal cannot unlock a dependent task', () => {
  const path = project + '?tab=notes'
  history.replaceState({}, '', path)
  expect(miraDestinationReady(path)).toBe(false)
  document.body.innerHTML = '<main data-mira-record="' + other + '" data-mira-tab="overview"></main>'
  const main = document.querySelector('main')
  expect(miraDestinationReady(path)).toBe(false)
  main.dataset.miraRecord = id
  expect(miraDestinationReady(path)).toBe(false)
  main.dataset.miraTab = 'notes'
  expect(miraDestinationReady(path)).toBe(true)
  const detail = project + '?task=' + other
  history.replaceState({}, '', detail)
  expect(miraDestinationReady(detail)).toBe(false)
  main.dataset.miraTask = other
  expect(miraDestinationReady(detail)).toBe(true)
})

test('only a lost navigation retries once, a redirect cancels the retry', async () => {
  jest.useFakeTimers()
  const retry = jest.fn(() => history.replaceState({}, '', '/dashboard/assets'))
  const lost = waitForMiraPage('/dashboard/assets', undefined, retry)
  await jest.advanceTimersByTimeAsync(3700)
  expect(await lost).toBe(true)
  const denied = waitForMiraPage('/dashboard/leave', undefined, retry)
  history.replaceState({}, '', '/login')
  await jest.advanceTimersByTimeAsync(3600)
  expect(await denied).toBe(false)
  expect(retry).toHaveBeenCalledTimes(1)
})
