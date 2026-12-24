import fs from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'
const read = file => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
test.each([
  ['app/dashboard/team/members/[id]/member.module.css', 'dashboard'],
  ['app/dashboard/calendar/calendar.module.css', 'page'],
])('%s never hides the sole shared content frame as an obsolete bottom spacer', (file, pageClass) => {
  const main = document.createElement('main')
  main.className = 'dashboard-page-canvas'
  main.innerHTML = `<div class="dashboard-content-frame"><div class="dashboard-route-stage"><div class="dashboard-route-page"><div class="${pageClass}">Page content</div></div></div></div>`
  const frame = main.firstElementChild
  expect(frame).toBe(main.lastElementChild)
  expect(frame.matches(`main.dashboard-page-canvas:has(.${pageClass}) > div:last-child`)).toBe(true)
  // Match route CSS against the current shell shape. The former last-child
  // spacer selector matched this frame and hid all loaded page content.
  postcss.parse(read(file)).walkRules(rule => {
    if (!rule.nodes.some(node => node.prop === 'display' && node.value === 'none')) return
    for (const selector of rule.selectors) {
      if (!selector.startsWith(':global(main.dashboard-page-canvas)')) continue
      const domSelector = selector.replace(/:global\(([^)]+)\)/g, '$1')
      expect(frame.matches(domSelector)).toBe(false)
    }
  })
})
test('employee navigation is icon-only and viewport panels grow into free space', () => {
  const page = read('app/dashboard/team/members/[id]/page.js')
  expect(page).toContain('aria-label="Back to previous page"')
  expect(page).toContain('className={styles.backButton}')
  expect(read('app/dashboard/team/members/[id]/member.module.css')).toContain('flex: 1 0 auto; margin-bottom: 0')
  expect(read('app/dashboard/chat/chat.module.css')).toContain('.page .shell { flex:1; height:auto; min-height:0;')
  expect(read('app/dashboard/calendar/calendar.module.css')).not.toContain('min-height: 680px')
})
test('sticky filters use the enclosing surface and only fall back to the page outside cards', () => {
  function rule(file, selector) {
    const css = postcss.parse(read(file))
    return css.nodes.find(node => node.selector === selector)
  }
  const dashboard = 'app/dashboard/dashboard-layout.css'
  const filters = rule(dashboard, 'main.dashboard-page-canvas [data-dashboard-filters]')
  expect(filters.nodes).toEqual(expect.arrayContaining([
    expect.objectContaining({ prop: 'position', value: 'sticky' }),
    expect.objectContaining({ prop: 'background-color', value: 'var(--dashboard-panel-bg, var(--color-bg-main))' }),
  ]))
  // The flat card reset is !important. Check the override in the actual
  // dashboard frame, including plain utility-class bars such as Whiteboard.
  const override = rule('styles/flat-content.css',
    'html body main.dashboard-page-canvas .dashboard-content-frame .dashboard-route-page :is([data-dashboard-filters], [data-content-surface].sticky)')
  expect(override.nodes).toEqual(expect.arrayContaining([
    expect.objectContaining({ prop: 'background-color', important: true, value: 'var(--dashboard-panel-bg, var(--color-bg-main))' }),
  ]))
  expect(rule(dashboard, 'main.dashboard-page-canvas .bg-default-50 > [data-dashboard-filters]')).toBeUndefined()
  for (const [file, selector, background] of [
    ['components/ui/fernly/elements.module.css', '.card.card', '--color-bg-card'],
    ['app/dashboard/projects/approvals/approvals.module.css', '.queue', '--color-bg-main'],
  ]) {
    const panel = rule(file, selector)
    expect(panel.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ prop: '--dashboard-panel-bg', value: expect.stringContaining(background) }),
      expect.objectContaining({ prop: 'background', value: 'var(--dashboard-panel-bg)' }),
    ]))
  }
})

test('dashboard layout delegates its geometry to a single shared frame', () => {
  const layout = read('app/dashboard/layout.js')
  expect(layout).toContain('className="dashboard-content-frame"')
  expect(layout).not.toContain("isChatPage ? 'sm:pb-16 px-0")
  expect(read('app/layout.js')).toContain("import './dashboard/dashboard-layout.css'")
})
test('desktop and compact content edges follow the matching header controls', () => {
  const css = read('app/dashboard/dashboard-layout.css')
  expect(css).toMatch(/:root\s*\{[^}]*--dashboard-header-inset: 10px;\s*--dashboard-page-gutter: var\(--dashboard-header-inset\);/)
  expect(css).toMatch(/\.talio-navigation-header\s*\{[^}]*padding: var\(--dashboard-header-inset\);/)
  expect(css).toMatch(/\.talio-navigation-header\s*\{[^}]*padding: 6px var\(--dashboard-page-gutter\);/)
  expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{\s*\.dashboard-floating-shell\s*\{[^}]*--dashboard-page-gutter: clamp\(14px, 4vw, 24px\)/)
  expect(css.match(/--dashboard-gutter-top:\s*[^;]+;/g)).toEqual(['--dashboard-gutter-top: 0;'])
  expect(css.match(/--dashboard-gutter-x:\s*[^;]+;/g)).toEqual(Array(2).fill('--dashboard-gutter-x: var(--dashboard-page-gutter);'))
  expect(css.match(/--dashboard-gutter-bottom:\s*[^;]+;/g)).toEqual(['--dashboard-gutter-bottom: 0;'])
  expect(css).not.toMatch(/\.dashboard-content-column\s*\{[^}]*padding-bottom:/)
  expect(css).toContain('padding: var(--dashboard-gutter-top) var(--dashboard-gutter-x) var(--dashboard-gutter-bottom);')
  expect(css).not.toMatch(/\.dashboard-content-frame[^{}]*\{[^}]*padding-bottom:/)
  expect(css).toContain('.dashboard-route-page > :is(div, section, article, form, main)')
  expect(css).toContain(':not([role="dialog"])')
  expect(css).toContain('--dashboard-heading-weight: 500')
  expect(css).not.toMatch(/\.dashboard-route-page\s+\*\s*\{/)
})
test('sidebar, widget, loading, card and directory frames use the same responsive corner token', () => {
  const layout = read('app/dashboard/dashboard-layout.css')
  expect(layout).toContain('--dashboard-container-radius: var(--dashboard-shell-radius);')
  const frames = [
    ['components/dashboard/HomeDashboard.module.css', '.widget'],
    ['components/dashboard/HomeDashboard.module.css', '.loading > div'],
    ['components/ui/fernly/elements.module.css', '.card.card'],
    ['styles/record-lists.css', 'div[data-record-list]'],
    ['components/tasks/KanbanBoard.module.css', '.column'],
    ['app/dashboard/calendar/calendar.module.css', '.card'],
  ]
  for (const [file, selector] of frames) {
    const radii = []
    postcss.parse(read(file)).walkRules(rule => {
      if (rule.selectors.includes(selector)) rule.walkDecls('border-radius', decl => radii.push(decl.value))
    })
    expect(radii.length).toBeGreaterThan(0)
    for (const radius of radii) expect(radius).toMatch(/^var\(--dashboard-container-radius[,)]/)
  }
})
test('the phone dock floats above the scrollport and only its two surfaces intercept taps', () => {
  const css = read('app/dashboard/dashboard-layout.css')
  const layout = read('app/dashboard/layout.js')
  const sheet = postcss.parse(css)
  const nav = sheet.nodes.flatMap(rule => rule.nodes || []).find(rule => rule.selector === '.talio-bottom-nav')
  expect(nav.parent.params).toBe('(max-width: 767px)')
  expect(Object.fromEntries(nav.nodes.map(({prop, value}) => [prop, value]))).toMatchObject({
    position: 'fixed', bottom: 'var(--pn-edge)', background: 'transparent', 'pointer-events': 'none',
  })
  expect(css).toMatch(/\.pill-nav__surface\s*\{[^}]*pointer-events: auto;/)
  expect(css).toContain('--pn-edge: var(--dashboard-safe-bottom);')
  expect(css).toContain('--dock-clearance: calc(var(--pn-height) + 12px);')
  expect(css).toContain('scroll-padding-block-end: var(--dock-clearance)')
  expect(css).toContain('padding-block-end: var(--dock-clearance)')
  expect(css).toContain('[data-mail-composer]')
  expect(css).toContain('[aria-modal="true"]')
  expect(css).toContain('body:has(> [data-talio-popup-portal]) .talio-bottom-nav')
  expect(css).toMatch(/\.dashboard-content-frame:has\(\[data-page-sizing="viewport"\]\)\s*\{\s*padding-block-end: 0;/)
  for (const file of ['app/dashboard/chat/chat.module.css', 'app/dashboard/team/members/[id]/member.module.css']) {
    expect(read(file)).toContain('padding-block-end: var(--dock-clearance)')
  }
  expect(read('components/BottomNav.js')).not.toContain('fixed bottom-0')
  expect(layout).not.toContain('shouldShowFade')
  expect(layout).toContain('className="dashboard-content-column flex-1')
  expect(layout).not.toContain('Bottom padding for mobile nav')
  expect(layout).not.toContain('Bottom padding for desktop')
  expect(layout).not.toContain("shouldShowFade ? 'h-20' : 'h-16'")
})
test('page headings and adjacent copy share the performance typography, excluding overlays', () => {
  const css = read('app/dashboard/dashboard-layout.css')
  expect(css).toContain('--dashboard-heading-size: clamp(28px, 3vw, 42px)')
  expect(css).toContain('--dashboard-heading-tracking: -.045em')
  expect(css).toContain('--dashboard-heading-caption-size: 13px')
  expect(css).toContain('line-height: var(--dashboard-heading-leading) !important')
  expect(css).toContain(':is(p:has(+ h1), h1 + p)')
  expect(css).toContain('[role="dialog"] *, [data-mira] *, [data-page-overlay] *')
  expect(css).toContain('text-transform: none !important')
})
