import fs from 'fs'
import path from 'path'

describe('sidebar search layout', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'components/sidebar/SlidingSidebar.js'), 'utf8')

  test('uses one concise accessible search label for the shared drawer', () => {
    expect(source.match(/aria-label="Search"/g)).toHaveLength(1)
    expect(source).toContain('placeholder="Search"')
    expect(source).toContain('aria-label="Search"')
    expect(source).not.toContain('Find a tool')
  })

  test('keeps clear space below the search field', () => {
    expect(source).toMatch(/talio-sidebar-search[^"\n]*\bmb-5\b/)
  })

  test('assigns the search boundary to its wrapper', () => {
    expect(source).toMatch(/<label data-search-container className="talio-sidebar-search/)
  })
})
