import routes from './miraAppRoutes.generated.json'

// Both sides use the same build-generated App Router inventory. Only support
// known ID shapes, never a catch-all, an auth token or an arbitrary slug.
const idPattern = /^[a-f\d]{24}$/i
const slot = /^\[(?:id|roomId|projectId)\]$/
export const miraRoutes = routes.filter(route => /^\/dashboard(?:\/|$)/.test(route) &&
  !/\/(?:user-passwords|fcm-diagnostic|mira\/connect)(?:\/|$)/.test(route))
const staticPaths = new Set(miraRoutes.filter(route => !route.includes('[')))
const dynamic = miraRoutes.filter(route => route.includes('[')).map(template => ({ template, parts: template.split('/') }))
export const miraQueryRoutes = {
  '/dashboard/settings': { tab: ['company', 'recruitment', 'geofencing', 'attendance-machines', 'payroll', 'notifications', 'mira', 'induction', 'productivity'] },
  '/dashboard/projects/my-tasks': { task: 'id' },
  '/dashboard/projects/[projectId]': { task: 'id', tab: ['overview', 'tasks', 'members', 'notes', 'timeline', 'status-requests'] },
  '/dashboard/leave/approvals': { status: ['all', 'pending', 'approved', 'rejected'] },
}
export function miraRouteTemplate(path) {
  if (typeof path !== 'string') return null
  const pathname = path.split('?')[0]
  if (staticPaths.has(pathname)) return pathname
  const parts = pathname.split('/')
  return dynamic.find(route => route.parts.length === parts.length &&
    route.parts.every((part, i) => slot.test(part) ? idPattern.test(parts[i]) : part === parts[i]))?.template || null
}

// Valid structure only. The chat router separately checks provenance and
// destination APIs still enforce the caller's role, tenant and record access.
export function miraAppPath(value) {
  if (typeof value !== 'string' || value.length > 220 || !value.startsWith('/dashboard') || /[#\\%\s]/.test(value)) return null
  const [pathname, query, extra] = value.split('?')
  const route = miraRouteTemplate(pathname)
  if (extra !== undefined || !route) return null
  if (query === undefined) return pathname
  const match = /^([a-z]+)=([a-zA-Z0-9-]+)$/.exec(query)
  if (!match) return null
  const rule = miraQueryRoutes[route]?.[match[1]]
  return (rule === 'id' ? idPattern.test(match[2]) : Array.isArray(rule) && rule.includes(match[2])) ? value : null
}

export function miraRouteForId(template, id) {
  if (typeof template !== 'string' || typeof id !== 'string' || !idPattern.test(id)) return null
  const path = template.split('?')[0]
  if (!dynamic.some(route => route.template === path)) return null
  return miraAppPath(template.replace(/\[(?:id|roomId|projectId)\]/, id))
}

export function miraRecordTarget(path) {
  const route = miraRouteTemplate(path)
  if (!route) return null
  const [pathname, query] = path.split('?')
  const index = route.split('/').findIndex(part => slot.test(part))
  const id = index < 0 ? null : pathname.split('/')[index]
  const task = new URLSearchParams(query).get('task')
  return id || task ? { route, id, task } : null
}
