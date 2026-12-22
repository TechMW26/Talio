import { render, screen, fireEvent } from '@testing-library/react'
import fs from 'fs'
import CustomizableDashboard from '@/components/dashboard/CustomizableDashboard'

const mockWidgets = ['check-in-out', 'team-attendance', 'attendance-summary', 'today-tasks', 'leave-requests', 'quick-glance', 'leave-balance', 'announcements', 'my-assets'].map(id => ({ id, name: id }))
jest.mock('framer-motion', () => ({ useReducedMotion: () => false, motion: { span: ({ layoutId, transition, ...props }) => <span {...props} /> } }))
jest.mock('@/components/dashboard/ActionableInsights', () => ({ __esModule: true, default: () => <div>Existing productivity tools</div> }))
const widgets = Object.fromEntries(mockWidgets.map(widget => [widget.id, <div key={widget.id}>Widget {widget.id}</div>]))

test('Today shows the next action, agenda and two permitted previews without a tools rail', () => {
  render(<CustomizableDashboard userRole="admin" displayName="Sam" profile={{ firstName: 'Sam' }}
    agenda={<div>Next meeting</div>} widgetComponents={widgets} />)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sam')
  expect(screen.getByRole('link', { name: 'My profile' })).toHaveAttribute('href', '/dashboard/profile')
  const today = screen.getByRole('tabpanel', { name: 'Today' })
  for (const item of ['Widget check-in-out', 'Next meeting', 'Widget today-tasks', 'Widget leave-requests']) {
    expect(today).toHaveTextContent(item)
  }
  expect(screen.queryByText('Widget announcements')).toBeNull()
  expect(screen.queryByText('Existing productivity tools')).toBeNull()
  expect(screen.queryByRole('button', { name: /Customize|Add widget/ })).toBeNull()
  expect(screen.queryByRole('navigation', { name: 'Widget views' })).toBeNull()
})

test('named views expose the full attendance section and reset when changing categories', () => {
  render(<CustomizableDashboard userRole="admin" widgetComponents={widgets} />)
  const attendance = screen.getByRole('tab', { name: 'Attendance' })
  fireEvent.click(attendance)
  expect(screen.getByText('Widget team-attendance')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /Attendance Summary/ }))
  expect(screen.getByText('Widget attendance-summary')).toBeVisible()
  expect(screen.getByText('Widget quick-glance')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Leave Balance' }))
  expect(screen.getByText('Widget leave-balance')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Leave Balance' })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('tab', { name: 'Work & approvals' }))
  expect(screen.getByText('Widget today-tasks')).toBeVisible()
  fireEvent.click(attendance)
  expect(screen.getByRole('button', { name: 'Team Attendance' })).toHaveAttribute('aria-current', 'page')
})

test('short cards share a column with related widgets and shortcuts promote the selected view without remounting', () => {
  const components = Object.fromEntries(['leave-requests', 'goals-widget', 'project-tasks', 'quick-actions', 'today-tasks', 'my-helpdesk']
    .map(id => [id, <input key={id} aria-label={id} />]))
  render(<CustomizableDashboard userRole="admin" widgetComponents={components} />)
  const stacks = screen.getByRole('tabpanel').querySelectorAll('[data-widget-stack]')
  expect(stacks).toHaveLength(2)
  expect(screen.getAllByRole('textbox')).toHaveLength(6)
  const search = screen.getByLabelText('today-tasks')
  fireEvent.change(search, { target: { value: 'still here' } })
  fireEvent.click(screen.getByRole('button', { name: /Today.s Tasks/ }))
  expect(stacks[0].firstElementChild).toContainElement(search)
  expect(stacks[1].firstElementChild).toContainElement(screen.getByLabelText('my-helpdesk'))
  expect(screen.getByLabelText('today-tasks')).toHaveValue('still here')
})

test('offscreen feeds wait for intersection or explicit selection', () => {
  const previous = window.IntersectionObserver
  const observe = jest.fn()
  window.IntersectionObserver = class { observe = observe; disconnect() {} }
  try {
    render(<CustomizableDashboard userRole="admin" widgetComponents={{ ...widgets, 'goals-widget': <div>Goals</div> }} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Work & approvals' }))
    expect(observe).toHaveBeenCalled()
    expect(screen.queryByText('Widget today-tasks')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Today.s Tasks/ }))
    expect(screen.getByText('Widget today-tasks')).toBeVisible()
  } finally {
    window.IntersectionObserver = previous
  }
})

test('Today can use additional preloaded feeds without repeating the primary cards', () => {
  render(<CustomizableDashboard userRole="admin" widgetComponents={widgets} extraPreviews={['announcements', 'holidays']} />)
  expect(screen.getAllByText('Widget announcements')).toHaveLength(1)
  expect(screen.getAllByText('Widget today-tasks')).toHaveLength(1)
  expect(screen.queryByText('Widget leave-balance')).toBeNull()
})

test('keyboard navigation moves focus and selects the corresponding panel', () => {
  render(<CustomizableDashboard userRole="admin" widgetComponents={widgets} />)
  const today = screen.getByRole('tab', { name: 'Today' })
  fireEvent.keyDown(today, { key: 'End' })
  expect(screen.getByText('Widget my-assets')).toBeVisible()
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Reports' }), { key: 'ArrowLeft' })
  const people = screen.getByRole('tab', { name: 'People & updates' })
  expect(people).toHaveFocus()
  expect(screen.getByRole('tabpanel', { name: 'People & updates' })).toHaveTextContent('Widget announcements')
  fireEvent.keyDown(people, { key: 'Home' })
  expect(today).toHaveFocus()
  expect(today).toHaveAttribute('aria-selected', 'true')
})

test('employees only see authorized highlights and categories', () => {
  render(<CustomizableDashboard userRole="employee" widgetComponents={widgets} />)
  expect(screen.queryByText('Widget leave-requests')).toBeNull()
  expect(screen.getByText('Widget announcements')).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: 'Attendance' }))
  expect(screen.queryByText('Widget team-attendance')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Team Attendance' })).toBeNull()
})

test('quick actions precede the task list without taking a full-height widget slot', () => {
  render(<CustomizableDashboard userRole="employee" widgetComponents={{
    'project-tasks': <div>Assigned tasks</div>,
    'quick-actions': <div>Shortcuts</div>,
  }} />)
  const panel = screen.getByRole('tabpanel', { name: 'Work & approvals' })
  expect(panel.firstElementChild).toBe(screen.getByText('Shortcuts'))
  expect(panel.querySelectorAll('.dashboard-widget-enter')).toHaveLength(1)
  expect(panel.lastElementChild).toHaveTextContent('Assigned tasks')
})

test('department heads retain their management widgets', () => {
  render(<CustomizableDashboard userRole="department_head" widgetComponents={widgets} />)
  fireEvent.click(screen.getByRole('tab', { name: 'Attendance' }))
  expect(screen.getByText('Widget team-attendance')).toBeVisible()
})

test('without attendance or reminders, home opens the first available section or the empty state', () => {
  const view = render(<CustomizableDashboard widgetComponents={{ announcements: widgets.announcements }} />)
  expect(screen.queryByRole('tab', { name: 'Today' })).toBeNull()
  expect(screen.getByText('Widget announcements')).toBeVisible()
  view.rerender(<CustomizableDashboard widgetComponents={{}} />)
  expect(screen.getByText('No widgets available')).toBeVisible()
})

test('home reaches the shared shell edge without a second bottom gutter', () => {
  const layout = fs.readFileSync('app/dashboard/dashboard-layout.css', 'utf8')
  expect(layout).toContain('--dashboard-gutter-bottom: 0;')
  expect(layout).toContain('padding-block: var(--dashboard-safe-top) var(--dashboard-safe-bottom)')
  const mobile = fs.readFileSync('components/dashboard/MobileHome.module.css', 'utf8')
  expect(mobile).toContain('padding: 0 2px var(--dock-clearance, 0px);')
  expect(mobile).toMatch(/@media \(min-width: 768px\)\s*\{\s*\.home, \.detail\s*\{[^}]*padding-inline:/)
  expect(layout).toMatch(/\.dashboard-content-frame:has\(\[data-page-sizing="viewport"\]\)\s*\{[^}]*padding-block-end: 0;/)
  expect(fs.readFileSync('components/dashboards/UnifiedDashboard.js', 'utf8').match(/data-dashboard-home/g)).toHaveLength(2)
  expect(fs.readFileSync('app/dashboard/page.js', 'utf8')).toContain('data-dashboard-home')
})

test('all dashboard pages omit extra top padding at every breakpoint', () => {
  const layout = fs.readFileSync('app/dashboard/dashboard-layout.css', 'utf8')
  expect(layout.match(/--dashboard-gutter-top:\s*[^;]+;/g)).toEqual(['--dashboard-gutter-top: 0;'])
  expect(layout).toContain('padding: var(--dashboard-gutter-top) var(--dashboard-gutter-x) var(--dashboard-gutter-bottom);')
})

test('dashboard has bounded content rows and reduced-motion support', () => {
  const css = fs.readFileSync('components/dashboard/HomeDashboard.module.css', 'utf8')
  expect(css).toContain('height: 100%; min-height: 0')
  expect(css).toContain('grid-template-rows: minmax(0, 1fr)')
  expect(css).toContain('overflow: hidden')
  expect(css).toContain('@media (prefers-reduced-motion: reduce)')
})
