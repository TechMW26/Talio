// Presentation only. The router, sidebar and permission checks remain authoritative.
// Static destinations (e.g. projects/create) must win over dynamic detail URLs.
const layouts = {
  home: [
    '/dashboard',
  ],
  tasks: [
    '/dashboard/todo', '/dashboard/projects/my-tasks',
  ],
  boards: [
    '/dashboard/talioboard',
  ],
  canvas: [
    '/dashboard/talioboard/[id]',
  ],
  list: [
    '/dashboard/projects', '/dashboard/projects/assigned-tasks', '/dashboard/attendance/checkins',
    '/dashboard/leave/requests', '/dashboard/leave-types', '/dashboard/team/my-teams',
    '/dashboard/departments', '/dashboard/designations', '/dashboard/performance',
    '/dashboard/recruitment', '/dashboard/announcements', '/dashboard/expenses',
    '/dashboard/documents', '/dashboard/assets', '/dashboard/policies', '/dashboard/helpdesk',
    '/dashboard/rbac/roles', '/dashboard/settings', '/dashboard/settings/geofence-locations',
    '/dashboard/settings/notifications', '/dashboard/fcm-diagnostic', '/debug/tasks', '/download',
    '/resources', '/superadmin/companies', '/superadmin/plans', '/superadmin/reminders',
    '/superadmin/security',
  ],
  queue: [
    '/dashboard/projects/approvals', '/dashboard/team/regularisation',
    '/dashboard/leave/approvals', '/dashboard/leave/encashment', '/dashboard/team/geofencing',
    '/dashboard/employees/onboarding-emails', '/dashboard/performance/appraisals',
    '/dashboard/recruitment/requisitions', '/dashboard/manpower-requests',
    '/dashboard/resignations', '/dashboard/payroll', '/dashboard/expenses/approvals',
    '/dashboard/helpdesk/manage',
  ],
  form: [
    '/dashboard/projects/create', '/dashboard/projects/[projectId]/edit', '/dashboard/reports',
    '/dashboard/leave/apply', '/dashboard/leave/work-from-home', '/dashboard/leave/early-leave',
    '/dashboard/employees/add', '/dashboard/employees/edit/[id]', '/dashboard/performance/create',
    '/dashboard/recruitment/create', '/dashboard/recruitment/edit/[id]',
    '/dashboard/announcements/create', '/dashboard/payroll/generate',
    '/dashboard/settings/preferences', '/superadmin/companies/new', '/superadmin/email',
  ],
  detail: [
    '/dashboard/projects/[projectId]', '/dashboard/leave', '/dashboard/team/members/[id]',
    '/dashboard/employees/[id]', '/dashboard/performance/my-performance',
    '/dashboard/recruitment/[id]', '/dashboard/recruitment/candidates/[id]',
    '/dashboard/meetings/[id]', '/dashboard/mira/connect', '/dashboard/profile',
    '/dashboard/app-info', '/superadmin/companies/[id]',
  ],
  metric: [
    '/dashboard/productivity', '/dashboard/attendance/report', '/dashboard/leave/balance',
    '/dashboard/admin/live-users', '/dashboard/performance/reports',
    '/dashboard/performance/reports/department/[id]', '/dashboard/recruitment/analytics',
    '/superadmin/dashboard', '/superadmin/analytics',
  ],
  calendar: [
    '/dashboard/calendar', '/dashboard/holidays', '/dashboard/recruitment/interviews',
    '/dashboard/meetings',
  ],
  time: [
    '/dashboard/attendance', '/clock', '/clock/[slug]',
  ],
  people: [
    '/dashboard/attendance/team', '/dashboard/leave/allocations', '/dashboard/team/members',
    '/dashboard/employees', '/dashboard/employees/user-passwords',
    '/dashboard/recruitment/candidates', '/dashboard/users',
  ],
  tree: [
    '/dashboard/hierarchy',
  ],
  auto: [
    '/dashboard/hrms', '/', '/auth/callback', '/superadmin',
  ],
  chat: [
    '/dashboard/chat',
  ],
  mail: [
    '/dashboard/mail',
  ],
  room: [
    '/dashboard/meetings/room/[roomId]', '/join/[guestLink]/room',
  ],
  money: [
    '/dashboard/payroll/payslips', '/dashboard/payroll/payslips/[id]',
  ],
  thread: [
    '/dashboard/helpdesk/[id]',
  ],
  feed: [
    '/dashboard/sandbox',
  ],
  status: [
    '/offline',
  ],
  login: [
    '/login', '/auth/change-password', '/auth/forgot-password', '/auth/reset-password/[token]',
    '/setup', '/setup/[code]', '/join/[guestLink]', '/superadmin/login',
  ],
}

const exact = new Map()
const dynamic = []
for (const [kind, routes] of Object.entries(layouts)) {
  for (const route of routes) {
    if (route.includes('[')) {
      dynamic.push([new RegExp('^' + route.replace(/\[\w+\]/g, '[^/]+') + '$'), kind])
    } else {
      exact.set(route, kind)
    }
  }
}

export function compactLayout(pathname) {
  const path = pathname?.replace(/\/$/, '') || '/'
  return exact.get(path) || dynamic.find(([pattern]) => pattern.test(path))?.[1]
}
