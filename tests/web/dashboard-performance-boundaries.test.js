import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import CustomizableDashboard from '@/components/dashboard/CustomizableDashboard'
import { CompanyFeaturesProvider, useCompanyFeatures } from '@/contexts/CompanyFeaturesContext'

jest.mock('@/components/dashboard/ActionableInsights', () => () => null)
jest.mock('framer-motion', () => ({
  useReducedMotion: () => true,
  motion: { span: () => null },
}))
jest.mock('@/contexts/SocketContext', () => ({ useSocket: () => ({ subscribe: () => () => {} }) }))

const fs = require('fs')
const path = require('path')

describe('dashboard performance boundaries', () => {
  test('workday panels fill their stage without clipping actions on short screens', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'components/widgets/CheckInOutWidget.module.css'), 'utf8')
    const punches = css.match(/\.punches\s*\{([^}]+)\}/)[1]
    expect(punches).toContain('display: grid')
    expect(punches).toContain('repeat(2, minmax(0, 1fr))')
    expect(punches).toContain('overflow: auto')
    const punch = css.match(/\.punch\s*\{([^}]+)\}/)[1]
    expect(punch).toContain('display: flex')
    expect(punch).toContain('justify-content: space-between')
    expect(css).not.toContain('padding-left: 16px')
    expect(css).toContain('@container (max-height: 520px)')
  })
  const layoutSource = fs.readFileSync(path.join(process.cwd(), 'app/dashboard/layout.js'), 'utf8')
  const transitionCss = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8')
  const transitionContext = fs.readFileSync(path.join(process.cwd(), 'contexts/PageTransitionContext.js'), 'utf8')
  const packageJson = require('../../package.json')
  const draggableWidgetSource = fs.readFileSync(path.join(process.cwd(), 'components/dashboard/DraggableWidget.js'), 'utf8')
  const unifiedDashboardSource = fs.readFileSync(path.join(process.cwd(), 'components/dashboards/UnifiedDashboard.js'), 'utf8')
  const validateAuthSource = fs.readFileSync(path.join(process.cwd(), 'app/api/auth/validate/route.js'), 'utf8')
  const loginSource = fs.readFileSync(path.join(process.cwd(), 'app/api/auth/login/route.js'), 'utf8')
  const authedSwrSource = fs.readFileSync(path.join(process.cwd(), 'hooks/useAuthedSWR.js'), 'utf8')
  const authSource = fs.readFileSync(path.join(process.cwd(), 'lib/auth.js'), 'utf8')
  const companyFeatureServerSource = fs.readFileSync(path.join(process.cwd(), 'lib/companyFeatures.server.js'), 'utf8')
  const clientDataSyncSource = fs.readFileSync(path.join(process.cwd(), 'lib/clientDataSync.js'), 'utf8')
  const socketContextSource = fs.readFileSync(path.join(process.cwd(), 'contexts/SocketContext.js'), 'utf8')
  const employeeStatsSource = fs.readFileSync(path.join(process.cwd(), 'app/api/dashboard/employee-stats/route.js'), 'utf8')
  const liveUsersSource = fs.readFileSync(path.join(process.cwd(), 'app/api/admin/live-users/route.js'), 'utf8')
  const liveUsersServiceSource = fs.readFileSync(path.join(process.cwd(), 'lib/adminOperations.server.js'), 'utf8')
  const managerStatsSource = fs.readFileSync(path.join(process.cwd(), 'app/api/dashboard/manager-stats/route.js'), 'utf8')
  const cacheSource = fs.readFileSync(path.join(process.cwd(), 'lib/cache.js'), 'utf8')

  test('does not bundle route skeletons into the persistent dashboard shell', () => {
    expect(layoutSource).not.toContain("@/components/ui/PageSkeletons")
    expect(layoutSource).toContain("@/components/ui/DashboardRouteTransition")
  })

  test('splits optional global dashboard experiences into independent chunks', () => {
    for (const component of [
      'ChatWidgetContainer',
      'ProfileCompletionModal',
      'WebPushPrompt',
      'DesktopNotificationPrompt',
      'MiraChatSidebar',
      'CelebrationPopup',
    ]) {
      expect(layoutSource).toMatch(new RegExp(`const ${component} = dynamic\\(`))
    }
  })

  test('uses CSS-driven transitions with a reduced-motion path', () => {
    expect(transitionCss).toContain('@keyframes dashboard-route-enter')
    expect(transitionCss).toContain('@keyframes dashboard-route-scan')
    expect(transitionCss).toContain('@media (prefers-reduced-motion: reduce)')
  })

  test('memoizes transition context and ignores modified navigation clicks', () => {
    expect(transitionContext).toContain('const value = useMemo(')
    expect(transitionContext).toContain('e.defaultPrevented')
    expect(transitionContext).toContain('e.metaKey')
    expect(transitionContext).toContain('e.ctrlKey')
  })

  test('uses the same Next.js runtime in development and production', () => {
    expect(packageJson.scripts.dev).toBe('node scripts/dev.cjs')
    const launcher = fs.readFileSync(path.join(process.cwd(), 'scripts/dev.cjs'), 'utf8')
    expect(launcher).toContain("require.resolve('next/dist/bin/next')")
    expect(launcher).toContain('`.next-dev-${port}`')
    expect(launcher).toContain('NEXT_DIST_DIR: dist')
    expect(packageJson.scripts.start).toContain('next start')
    expect(packageJson.dependencies['node-schedule']).toBeUndefined()
    expect(packageJson.dependencies['socket.io']).toBeUndefined()
  })

  test('native UI primitives do not import the heavy component library', () => {
    const native = fs.readFileSync(path.join(process.cwd(), 'components/ui/fernly/native.js'), 'utf8')
    expect(native).not.toContain('@heroui')
    expect(native).not.toContain('HeroModal')
  })

  test('does not schedule React rerenders for widget entrance or hover effects', () => {
    expect(draggableWidgetSource).not.toContain('setTimeout(')
    expect(draggableWidgetSource).not.toContain('onMouseEnter=')
    expect(draggableWidgetSource).not.toContain('onMouseLeave=')
    expect(draggableWidgetSource).not.toContain("transition || 'all")
    expect(draggableWidgetSource).toContain('dashboard-widget-enter')
    expect(draggableWidgetSource).not.toContain('group-hover:opacity-100')
    expect(draggableWidgetSource).toContain('editable &&')
  })

  test('keeps authentication off the dashboard data fan-out path', () => {
    expect(validateAuthSource).not.toContain('warmDashboardCaches')
    expect(loginSource).not.toContain('warmDashboardCaches')
  })

  test('removes unused authentication cache writes and keeps other writes nonblocking', () => {
    expect(authSource).not.toContain('setCache(authCacheKey')
    expect(companyFeatureServerSource).toContain('void setCache(cacheKey, response, 300)')
    expect(companyFeatureServerSource).not.toContain('await setCache(cacheKey, response, 300)')
    expect(cacheSource).toContain('waitUntil(remoteWrite)')
    expect(cacheSource).toContain("process.env.VERCEL === '1'")
  })

  test('mounts only the active bounded widget panel', () => {
    const widgets = Object.fromEntries(['check-in-out', 'attendance-summary', 'quick-glance', 'today-tasks']
      .map(id => [id, <div key={id} data-testid="mounted-widget">{id}</div>]))
    const mounted = () => screen.getAllByTestId('mounted-widget').map(node => node.textContent)
    render(<CustomizableDashboard userRole="admin" widgetComponents={widgets} />)
    expect(mounted()).toEqual(['check-in-out'])
    fireEvent.click(screen.getByRole('button', { name: 'Next widget panel' }))
    expect(mounted()).toEqual(['attendance-summary', 'quick-glance'])
    fireEvent.click(screen.getByRole('tab', { name: 'Work & approvals' }))
    expect(mounted()).toEqual(['today-tasks'])
    expect(screen.getByTestId('mounted-widget').parentElement).toHaveAttribute('data-scrollable-widget', 'true')
  })

  test('coalesces realtime dashboard bursts and in-flight requests', () => {
    expect(unifiedDashboardSource).toContain('dashboardStatsRequestRef.current')
    expect(unifiedDashboardSource).toContain('unifiedWidgetsRequestRef.current')
    expect(unifiedDashboardSource).toContain('scheduleDashboardRefresh()')
    expect(unifiedDashboardSource).toContain('}, 200)')
  })

  test.each([
    ['fresh', 60_000, 'office', true],
    ['expired', 300_000, 'office', false],
    ['future', -60_000, 'office', false],
    ['another tenant', 60_000, 'other', false],
    ['undated', null, 'office', false],
  ])('uses only valid tenant flags and rechecks access once for a %s cache', async (_, age, databaseName, usable) => {
    const originalFetch = global.fetch
    const key = 'talio_company_features_office'
    localStorage.setItem('user', JSON.stringify({ databaseName: 'office' }))
    localStorage.setItem('token', 'mock-session')
    localStorage.setItem(key, JSON.stringify({
      databaseName, cachedAt: age === null ? null : Date.now() - age,
      features: { miraAI: true }, miraAccess: { allowed: true },
    }))
    let resolve
    global.fetch = jest.fn(() => new Promise(done => { resolve = done }))
    try {
      const { result } = renderHook(useCompanyFeatures, { wrapper: CompanyFeaturesProvider })
      expect(Boolean(result.current.features)).toBe(usable)
      expect(result.current.miraAccess).toBeNull()
      expect(result.current.loading).toBe(true)
      await act(async () => {
        const pending = result.current.refreshFeatures()
        expect(global.fetch).toHaveBeenCalledTimes(1)
        resolve({ ok: true, json: async () => ({ success: true, features: {}, miraAccess: { allowed: false } }) })
        await pending
      })
      expect(result.current.loading).toBe(false)
      expect(result.current.miraAccess).toEqual({ allowed: false })
      expect(JSON.parse(localStorage.getItem(key))).not.toHaveProperty('miraAccess')
    } finally {
      global.fetch = originalFetch
      localStorage.clear()
    }
  })

  test('respects socket-only realtime data', () => {
    expect(authedSwrSource).toContain('options.refreshInterval ?? 0')
    expect(authedSwrSource).toContain('dedupingInterval: 5000')
    expect(clientDataSyncSource).toContain('REVALIDATION_DEBOUNCE_MS = 250')
    expect(clientDataSyncSource).not.toContain('scheduleApiRevalidation(mutate, scopes)')
    expect(socketContextSource).toContain('}, 60000) // Rare fallback only')
  })

  test('keeps editable dashboard views free of interval polling', () => {
    const eventDrivenViews = [
      'app/dashboard/admin/live-users/page.js',
      'app/dashboard/projects/page.js',
      'app/dashboard/projects/approvals/page.js',
      'app/dashboard/projects/my-tasks/page.js',
      'app/dashboard/projects/assigned-tasks/page.js',
      'app/dashboard/projects/[projectId]/page.js',
      'app/dashboard/team/geofencing/page.js',
      'components/employees/EmployeeLifecyclePanel.js',
      'components/widgets/AttendanceSummaryWidget.js',
      'components/widgets/EmployeeDirectoryWidget.js',
      'components/widgets/LeaveBalanceWidget.js',
    ]

    for (const file of eventDrivenViews) {
      const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8')
      expect(source).not.toMatch(/refreshInterval:\s*(?!0\b)\d+/)
    }
  })

  test('batches high-frequency dashboard database work', () => {
    expect((employeeStatsSource.match(/projectRows\(database, 'attendances'/g) || []).length).toBe(1)
    expect(employeeStatsSource).toContain("f('employee', employee._id), f('date', lastMonthStart, '>='), f('date', currentMonthEnd, '<=')")
    expect(employeeStatsSource).toContain('attendanceWindow')
    expect(employeeStatsSource).toContain('] = await Promise.all([')
    expect(liveUsersSource).toContain("handleAdminOperation(request, 'live-users')")
    expect(liveUsersServiceSource).toContain('new Map(attendance.map')
    expect(liveUsersServiceSource).not.toContain('todayAttendance.find(')
    expect(liveUsersServiceSource).not.toContain('allUsers.filter(')
    expect((managerStatsSource.match(/scopedEmployeeRows\(database, 'attendances'/g) || []).length).toBe(1)
    expect(managerStatsSource).toContain('todayAttendanceRows')
    expect(managerStatsSource).toContain('attendanceCountByStatus')
  })
})
