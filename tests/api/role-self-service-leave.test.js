import { effectiveRolePermissions } from '@/lib/permissions'
import { SYSTEM_ROLE_DEFINITIONS } from '@/lib/systemRoles'
import { checkPermission, PAGE_SLUGS } from '@/lib/permissions.shared'

jest.mock('@/lib/platform/firestoreApplication.server', () => ({ getFirestoreTenantDatabase: jest.fn() }))

const WFH = PAGE_SLUGS.LEAVE_WORK_FROM_HOME
const EARLY = PAGE_SLUGS.LEAVE_EARLY_LEAVE
const can = (permissions, slug, action = 'view') => checkPermission(permissions, slug, action)
const withoutPages = (permissions, ...slugs) => Object.fromEntries(Object.entries(permissions).filter(([slug]) => !slugs.includes(slug)))

describe('roles saved before Work From Home / Early Leave existed', () => {
  test('a system role saved earlier gets the pages Role Management shows as ticked', () => {
    const defaults = SYSTEM_ROLE_DEFINITIONS.employee.buildPermissions()
    const role = { name: 'employee', isSystemRole: true, permissions: withoutPages(defaults, WFH, EARLY) }
    const permissions = effectiveRolePermissions(role, defaults)
    expect(can(permissions, WFH)).toBe(true)
    expect(can(permissions, WFH, 'create')).toBe(true)
    expect(can(permissions, EARLY, 'create')).toBe(true)
  })

  test('a custom role that can apply for leave also gets WFH and Early Leave', () => {
    const role = { name: 'data_analyst', isSystemRole: false, permissions: {
      [PAGE_SLUGS.LEAVE_APPLY]: { canView: true, canCreate: true, canEdit: false, canDelete: false },
    } }
    const permissions = effectiveRolePermissions(role)
    expect(can(permissions, WFH, 'create')).toBe(true)
    expect(can(permissions, EARLY, 'create')).toBe(true)
  })

  test('a role that cannot apply for leave does not get them', () => {
    const permissions = effectiveRolePermissions({ name: 'kiosk', permissions: {
      [PAGE_SLUGS.LEAVE_APPLY]: { canView: false, canCreate: false },
    } })
    expect(can(permissions, WFH)).toBe(false)
  })

  test('if the admin switched WFH off for a role, it stays off', () => {
    const role = { name: 'intern', isSystemRole: false, permissions: {
      [PAGE_SLUGS.LEAVE_APPLY]: { canView: true, canCreate: true },
      [WFH]: { canView: false, canCreate: false },
    } }
    const permissions = effectiveRolePermissions(role)
    expect(can(permissions, WFH)).toBe(false)
    expect(can(permissions, EARLY)).toBe(true)
  })

  test('other pages are unchanged for custom roles', () => {
    const permissions = effectiveRolePermissions({ name: 'x', permissions: { [PAGE_SLUGS.LEAVE_APPLY]: { canView: true, canCreate: true } } })
    expect(can(permissions, PAGE_SLUGS.LEAVE_APPROVALS)).toBe(false)
    expect(can(permissions, PAGE_SLUGS.RBAC_ROLES)).toBe(false)
  })
})
