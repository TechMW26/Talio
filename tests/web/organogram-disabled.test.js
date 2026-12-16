import fs from 'node:fs'
import path from 'node:path'
import { getMenuItemsForRole } from '@/utils/roleBasedMenus'

const flatten = items => items.flatMap(item => [item.path, ...(item.submenu || []).map(sub => sub.path)])

describe('organogram is disabled', () => {
  test.each(['admin', 'hr', 'manager', 'department_head', 'team_leader', 'employee', 'unknown_role'])('no Organogram menu item for %s', role => {
    const items = getMenuItemsForRole(role)
    expect(flatten(items)).not.toContain('/dashboard/hierarchy')
    expect(items.map(item => item.name)).not.toContain('Organogram')
    expect(items.length).toBeGreaterThan(0)
  })

  test('direct link to the organogram redirects to the dashboard', () => {
    const layout = fs.readFileSync(path.join(process.cwd(), 'app/dashboard/hierarchy/layout.js'), 'utf8')
    expect(layout).toContain("redirect('/dashboard')")
    expect(layout).toContain('ORGANOGRAM_ENABLED')
  })
})
