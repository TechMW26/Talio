import fs from 'fs'
import path from 'path'

const source = fs.readFileSync(path.join(process.cwd(), 'components/HeaderSearch.js'), 'utf8')
test('one inline search has attached results with a touch-only background shade', () => {
  const header = fs.readFileSync(path.join(process.cwd(), 'components/Header.js'), 'utf8')
  expect(header.match(/<HeaderSearch \/>/g)).toHaveLength(1)
  expect(header).not.toContain('showMobileSearch')
  expect(source.match(/talio-popup-panel/g)).toHaveLength(1)
  expect(source).not.toContain('AnimatePresence')
  expect(source).toContain('data-search-shade')
  expect(fs.readFileSync('components/HeaderSearch.module.css', 'utf8')).toContain('backdrop-filter: blur(10px)')
  expect(source.match(/<input\b/g)).toHaveLength(1)
  expect(source).toContain('<AIActivityBeam active={busy}')
})
test('inline expansion respects reduced motion and retains shortcut focus', () => {
  const globals = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8')
  expect(globals).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{\s*--talio-popup-motion: none;/)
  expect(source).toContain('inputRef.current?.focus()')
  expect(source).toContain("event.key.toLowerCase() === 'k'")
  const css = fs.readFileSync(path.join(process.cwd(), 'components/HeaderSearch.module.css'), 'utf8')
  expect(css).toContain('position: absolute')
  expect(css).not.toMatch(/transition:[^;]*(width|flex-basis)/)
})

test('header search has no idle, active or result borders; activity glow remains search-only', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'components/HeaderSearch.module.css'), 'utf8')
  expect(css).not.toMatch(/border(?:-bottom|-color)?:\s*(?:1px|#93b4fa)/)
  expect(css).not.toMatch(/outline:\s*\d+px/)
  expect(css).toContain('.control[data-search-container]:has(input:focus-visible) { outline: none !important; box-shadow: none; border: 0; }')
  expect(source).toContain('<AIActivityBeam active={busy}')
})

test('search result rows override the shared pill radius with compact corners', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'components/HeaderSearch.module.css'), 'utf8')
  expect(css).toMatch(/\.shell \.result\.result\s*\{\s*border-radius:\s*8px;/)
  expect(source).toContain('className={styles.result}')
})

test('header search stacks above page content but below modal overlays', () => {
  const layout = fs.readFileSync(path.join(process.cwd(), 'app/dashboard/dashboard-layout.css'), 'utf8')
  const css = fs.readFileSync(path.join(process.cwd(), 'components/HeaderSearch.module.css'), 'utf8')
  const header = fs.readFileSync(path.join(process.cwd(), 'components/Header.js'), 'utf8')
  const globals = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8')
  expect(layout).toMatch(/\.dashboard-floating-shell \.talio-navigation-header\s*\{[^}]*z-index: 80;/)
  expect(header).not.toContain('z-[40]')
  expect(css).toContain('.shell { z-index: 20; }')
  expect(css).toMatch(/\.results\s*\{[^}]*z-index: 50;/)
  expect(globals).toContain('z-index: 99999 !important;')
})
