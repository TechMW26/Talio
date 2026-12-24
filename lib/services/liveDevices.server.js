import { isMobileDevice } from '../platform/mobileDevice'
import { collectFirestorePages } from '../platform/firestoreQueries.server'

const platforms = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }
const fresh = (date, now) => {
  const age = now - new Date(date)
  return age >= 0 && age < 120000
}

function clientType(agent) {
  if (/electron|talio desktop/i.test(agent)) return null // counted by the desktop process
  const os = /android/i.test(agent) ? 'Android' : isMobileDevice(agent) ? 'iOS' :
    /windows/i.test(agent) ? 'Windows' : /macintosh/i.test(agent) ? 'macOS' :
      /cros/i.test(agent) ? 'ChromeOS' : /linux/i.test(agent) ? 'Linux' : ''
  if (isMobileDevice(agent)) return { type: 'mobile', label: os + (/TalioMobile/i.test(agent) ? ' app' : ' mobile') }
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' :
    /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Web'
  return { type: 'web', label: os ? browser + ' · ' + os : browser }
}

// This random browser-profile key distinguishes simultaneous clients. It is
// neither a login credential nor proof of a desktop session.
export function updateClients(current, body, agent, now, remove = false) {
  const client = clientType(agent)
  const key = typeof body?.clientId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.clientId)
    ? body.clientId : 'legacy:' + (client?.label || 'desktop')
  const devices = (current?.clients || []).filter(d => d.key !== key && fresh(d.lastSeen, now))
  if (!remove && client && body?.visible !== false) devices.push({ key, ...client, lastSeen: now })
  return devices.slice(-12)
}

// Keep hardware identifiers, session handles, user agents and recovery tokens
// out of the admin response. Validate both identities before joining a device.
export async function recentDevices(database, now) {
  const since = new Date(+now - 120000)
  const recent = (name, field) => collectFirestorePages(database, name, {
    filters: [{ field, operator: '>=', value: since }],
  })
  const [clients, sessions, idle] = await Promise.all([
    recent('userpresences', 'lastHeartbeat'), recent('desktopsessions', 'lastSeen'), recent('desktopavailability', 'lastSeen'),
  ])
  const devices = new Map()
  function add(userId, employeeId, type, label, lastSeen) {
    if (!employeeId || !userId || !fresh(lastSeen, now)) return
    if (!devices.has(userId)) devices.set(userId, [])
    devices.get(userId).push({ employeeId, type, label, lastSeen })
  }
  for (const row of clients) {
    const legacy = !row.clients && clientType(row.userAgent || '')
    for (const d of row.clients || (legacy ? [{ ...legacy, lastSeen: row.lastHeartbeat }] : [])) {
      add(row.userId, row.employeeId, d.type, d.label, d.lastSeen)
    }
  }
  const monitored = new Set(sessions.map(row => row._id))
  for (const row of [...sessions, ...idle.filter(row => !monitored.has(row._id))]) {
    for (const d of row.devices || []) {
      if (d.paused || d.unavailable || !(new Date(d.until) > now) || !Object.hasOwn(platforms, d.platform)) continue
      add(row._id, row.employeeId, 'desktop', platforms[d.platform] + ' desktop', d.lastSeen)
    }
  }
  return devices
}
