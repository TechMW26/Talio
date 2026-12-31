// Desktops pulse once per minute. Pre-shift availability is short-lived,
// never a monitored lease or evidence for a checkout.
export const FRESH_MS = 90_000
const recent = (date, now) => +new Date(date) <= +now && +new Date(date) > +now - FRESH_MS

export function validDesktopDevice(userId, device, login, now) {
  if (!device?.id || !device.loginId || device.paused || device.unavailable ||
      !['win32', 'darwin', 'linux'].includes(device.platform) || !recent(device.lastSeen, now) ||
      !(new Date(device.until) > now)) return false
  return !!login?.isActive && String(login.user) === userId && new Date(login.expiresAt) > now
}

export async function activeDesktopDevice(tx, userId, device, now) {
  if (!device?.loginId) return false
  return validDesktopDevice(userId, device, await tx.get('usersessions', device.loginId), now)
}

export async function hasActiveDesktop(tx, userId, employeeId, accept = () => true) {
  // Match Live Users' precedence. A monitored lease may last five minutes;
  // its grace period is not proof that the desktop is still open.
  let presence
  try {
    presence = await tx.get('desktopsessions', userId) || await tx.get('desktopavailability', userId)
  } catch {
    return false
  }
  if (presence?._id !== userId || presence.employeeId !== employeeId || !Array.isArray(presence.devices)) return false
  for (const device of presence.devices) {
    try {
      if (await activeDesktopDevice(tx, userId, device, new Date()) && await accept(device)) return true
    } catch { return false }
  }
  return false
}

export async function noteIdleDesktop(tx, userId, employeeId, event, now, loginId = null) {
  const current = await tx.get('desktopavailability', userId)
  const devices = current?.employeeId === employeeId
    ? current.devices.filter(d => d.id !== event.sessionId && new Date(d.until) > now).slice(-9)
    : []
  if (!event.unavailable) devices.push({ id: event.sessionId, platform: event.platform, loginId, lastSeen: now, until: new Date(+now + FRESH_MS) })
  const next = { _id: userId, employeeId, devices, lastSeen: now }
  if (current) await tx.replace('desktopavailability', next)
  else if (devices.length) await tx.create('desktopavailability', next)
}

export async function desktopReminder(database, userId, employeeId, now = new Date()) {
  let timeout
  try {
    const presence = await Promise.race([
      database.get('desktopavailability', userId),
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 250) }),
    ])
    if (presence?.employeeId === employeeId && presence.devices.some(d => new Date(d.until) > now)) return null
  } catch {
    // If presence is unavailable, give a conditional reminder, not a failure.
  } finally {
    clearTimeout(timeout)
  }
  return 'Please open Talio on your desktop if it isn’t already running. You’re still clocked in.'
}

export function recentMobileCheckIn(shift, now) {
  return +new Date(shift.mobileCheckInAt) === +new Date(shift.checkIn) && recent(shift.checkIn, now)
}

// Evaluate at recovery and keep the disclosed rule fixed while the dialog is open.
// Ordinary web/desktop activity and old mobile logins do not count.
export async function mobileIsLive(tx, session, shift, now) {
  if (recentMobileCheckIn(shift, now)) return true
  const { records } = await tx.list('userpresences', {
    filters: [{ field: 'userId', operator: '==', value: session._id }], limit: 2,
  })
  const presence = records[0]
  return records.length === 1 && presence.employeeId === session.employeeId &&
    recent(presence.lastMobileHeartbeat, now) && new Date(presence.lastMobileHeartbeat) >= new Date(shift.checkIn)
}
