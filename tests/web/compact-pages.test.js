import fs from 'fs'
import path from 'path'
import postcss from 'postcss'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { compactLayout } from '@/lib/compactLayouts'
import CompactSection from '@/components/mobile/CompactSection'
import FormSections from '@/components/mobile/FormSections'
import SectionPicker, { SectionTabs } from '@/components/mobile/SectionPicker'
import EmployeeTabs from '@/app/dashboard/team/members/[id]/EmployeeTabs'

function pages(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory() && entry.name !== 'api') return pages(file)
    return entry.name === 'page.js' ? [file] : []
  })
}

const files = pages('app')

it('assigns every page a compact layout including dynamic URLs and prioritises named routes', () => {
  for (const file of files) {
    const url = '/' + path.dirname(file).split(path.sep).slice(1).join('/').replace(/\[\w+\]/g, 'record-42')
    expect({ url, layout: compactLayout(url) }).toEqual({ url, layout: expect.any(String) })
  }
  expect(compactLayout('/dashboard/projects/create/')).toBe('form')
  expect(compactLayout('/dashboard/projects/approvals')).toBe('queue')
  expect(compactLayout('/dashboard/projects/abc')).toBe('detail')
  expect(compactLayout('/dashboard/projects/abc/edit')).toBe('form')
  expect(compactLayout('/dashboard/projects/abc/unknown')).toBeUndefined()
})

it('restricts the shared page styles to compact screens and excludes the sidebar', () => {
  const sheet = postcss.parse(fs.readFileSync('styles/compact-pages.css', 'utf8'))
  sheet.walkRules(rule => {
    expect(rule.parent.name).toBe('media')
    expect(rule.parent.params).toMatch(/^screen and .*max-width: (767|1023)px\)$/)
    expect(rule.selector).not.toMatch(/sidebar/i)
  })
})

it('gives the blocked meeting preview its own space without the avatar underneath', () => {
  const lobby = fs.readFileSync('components/meetings/ManagedMeetingRoomSession.js', 'utf8')
  const css = fs.readFileSync('styles/compact-pages.css', 'utf8')
  expect(lobby).toContain('data-preview-state={previewStatus}')
  expect(lobby).toContain('data-preview-avatar')
  expect(css).toMatch(/\[data-preview-state="unavailable"\] > \[data-preview-avatar\]\s*\{\s*display: none;/)
  expect(css).toMatch(/\[data-meeting-camera-preview\] > :is\(\[role="status"\], \[data-preview-avatar\]\)\s*\{\s*position: relative;/)
})

it('keeps the phone record layout after the flat reset and below the tablet breakpoint', () => {
  const root = fs.readFileSync('app/layout.js', 'utf8')
  expect(root.indexOf('phone-pages.css')).toBeGreaterThan(root.indexOf('flat-content.css'))
  const sheet = postcss.parse(fs.readFileSync('styles/phone-pages.css', 'utf8'))
  sheet.walkRules(rule => {
    expect(rule.parent.name).toBe('media')
    expect(rule.parent.params).toBe('screen and (max-width: 767px)')
    expect(rule.selector).toContain('.dashboard-route-page')
  })
})

it('keeps phone field labels aligned with the original column order', () => {
  let count = 0
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8')
    // An expanded attendance row can itself contain a labelled punches table.
    for (const part of src.split(/<(?:NativeTable|table) data-compact-records/).slice(1)) {
      const table = part.split(/<\/(?:NativeTable|table)>/)[0]
      const headings = Array.from(table.matchAll(/<th\b[^>]*>([^<]*)(?:<br\s*\/>|<\/th>)/g), m => m[1].trim())
      const fields = Array.from(table.matchAll(/<td data-field=("([^"]+)"|\{[^}]+\})/g), m => m[2] || m[1])
      if (headings[0] === '{heading}') {
        const series = table.match(/\{\[([^\]]+)\]\.map\(heading/)[1]
        headings.splice(0, 1, ...Array.from(series.matchAll(/'([^']+)'/g), m => m[1]))
      }
      if (table.includes('data-bulk-select')) {
        expect(table).toMatch(/<thead[\s\S]*?aria-label="Select all [^"]+"/)
        expect(table).toMatch(/<td data-select-row=""[\s\S]*?aria-label=\{`Select /)
      }
      expect({ file, fields }).toEqual({ file, fields: headings })
      expect(fields.length).toBeGreaterThan(0)
      count++
    }
  }
  expect(count).toBeGreaterThanOrEqual(31)
})

describe('progressive disclosure', () => {
  let width
  const changes = new Set()
  const original = window.matchMedia
  beforeEach(() => {
    width = 390
    window.matchMedia = query => ({
      get matches() { return width <= Number(query.match(/(\d+)px/)?.[1]) },
      addEventListener: (_, cb) => changes.add(cb),
      removeEventListener: (_, cb) => changes.delete(cb),
    })
  })
  afterEach(() => { window.matchMedia = original })
  function resize(value) {
    width = value
    act(() => changes.forEach(notify => notify()))
  }

  it('keeps one copy of fields with their values and restores the desktop structure', () => {
    const { container } = render(<CompactSection title="Filters">
      <div><input aria-label="Name" /></div>
      <div id="team">Team</div>
    </CompactSection>)
    const field = screen.getByLabelText('Name')
    const toggle = screen.getByRole('button', { name: 'Filters' })
    expect(toggle.getAttribute('aria-controls')).toContain('team')
    expect(field.parentNode).toHaveAttribute('data-compact-collapsed', 'true')
    fireEvent.click(toggle)
    fireEvent.change(field, { target: { value: 'Team A' } })
    fireEvent.click(toggle)
    resize(820)
    expect(screen.queryByRole('button')).toBeNull()
    expect(container.children).toHaveLength(2)
    expect(screen.getByLabelText('Name')).toBe(field)
    expect(field).toHaveValue('Team A')
    expect(field.parentNode).not.toHaveAttribute('data-compact-collapsed')
    resize(390)
    fireEvent.invalid(field)
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
  })

  it('switches long controlled navigation without losing counts or rendering duplicate controls', () => {
    const change = jest.fn()
    const options = [{ id: 'jobs', label: 'Jobs', count: 0 }, { id: 'reviews', label: 'Reviews', count: 3 }]
    render(<SectionPicker label="View" options={options} value="jobs" onChange={change}>
      <button>Desktop tabs</button>
    </SectionPicker>)
    for (const width of [390, 820]) {
      resize(width)
      expect(screen.queryByText('Desktop tabs')).toBeNull()
      expect(screen.queryByRole('combobox')).toBeNull()
      expect(screen.getByRole('tablist', { name: 'View' })).toBeVisible()
      expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('Jobs 0')
      fireEvent.click(screen.getByRole('tab', { name: 'Reviews 3' }))
      expect(change).toHaveBeenCalledWith('reviews')
    }
    resize(1366)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByText('Desktop tabs')).toBeVisible()
  })

  it('links the employee tabs to the active panel on phones and tablets', () => {
    const change = jest.fn()
    const { rerender } = render(<EmployeeTabs active="overview" onChange={change} />)
    expect(screen.getAllByRole('tab')).toHaveLength(8)
    const overview = screen.getByRole('tab', { name: 'Overview' })
    expect(overview).toHaveAttribute('id', 'employee-tab-overview')
    fireEvent.keyDown(overview, { key: 'ArrowLeft' })
    expect(change).toHaveBeenCalledWith('reviews')
    expect(screen.getByRole('tab', { name: 'Reviews' })).toHaveFocus()
    resize(820)
    rerender(<EmployeeTabs active="reviews" onChange={change} />)
    expect(screen.getByRole('tab', { selected: true })).toHaveAttribute('aria-controls', 'employee-panel-reviews')
    fireEvent.click(screen.getByRole('tab', { name: 'Productivity & screenshots' }))
    expect(change).toHaveBeenCalledWith('screenshots')
  })

  it('does not run Smart insights while navigating across tabs', () => {
    const change = jest.fn()
    render(<SectionTabs label="Analytics view" options={[{ id: 'summary', label: 'Summary' }, { id: 'ai', label: 'Smart insights' }]}
      value="summary" onChange={change} manual />)
    fireEvent.keyDown(screen.getByRole('tab', { selected: true }), { key: 'End' })
    const smart = screen.getByRole('tab', { name: 'Smart insights' })
    expect(smart).toHaveFocus()
    expect(change).not.toHaveBeenCalled()
    fireEvent.click(smart)
    expect(change).toHaveBeenCalledWith('ai')
  })

  it('offers a repeatable button for each form section on compact screens', () => {
    render(<form data-compact-page="form">
      <FormSections labels={['Contact', 'Work', 'Pay', 'Account']} />
      <div tabIndex={-1} data-form-section="2">Pay details</div>
    </form>)
    const field = screen.getByText('Pay details')
    field.scrollIntoView = jest.fn()
    for (const width of [390, 820]) {
      resize(width)
      expect(screen.queryByRole('combobox')).toBeNull()
      expect(screen.getAllByRole('button')).toHaveLength(4)
      fireEvent.click(screen.getByRole('button', { name: 'Pay' }))
      expect(field).toHaveFocus()
    }
    expect(field.scrollIntoView).toHaveBeenCalledTimes(2)
    resize(1280)
    expect(screen.queryByRole('navigation', { name: 'Form sections' })).toBeNull()
  })

  it('jumps to visible sections without submitting or adding controls on desktop', () => {
    const submit = jest.fn(event => event.preventDefault())
    render(<form data-compact-page="form" onSubmit={submit}>
      <FormSections labels={['Personal', 'Employment']} />
      <div tabIndex={-1} data-form-section="0">Profile</div>
      <div tabIndex={-1} data-form-section="1">Salary</div>
      <CompactSection tablet title="Extras"><div>Help</div></CompactSection>
    </form>)
    const section = screen.getByText('Salary')
    section.scrollIntoView = jest.fn()
    resize(1023)
    fireEvent.click(screen.getByRole('button', { name: 'Employment' }))
    expect(section).toHaveFocus()
    expect(section.scrollIntoView).toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Extras' })).toBeInTheDocument()
    resize(1024)
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Help')).not.toHaveAttribute('data-compact-collapsed')
  })
})
