// Desktops pulse once per minute. Availability before a shift is just a short-lived
// hint for the mobile UI, never a monitored lease or evidence for a checkout.
const FRESH_MS = 90_000
const recent = (date, now) => +new Date(date) <= +now && +new Date(date) > +now - FRESH_MS

export async function noteIdleDesktop(tx, userId, employeeId, event, now) {
  const current = await tx.get('desktopavailability', userId)
  const devices = current?.employeeId === employeeId
    ? current.devices.filter(d => d.id !== event.sessionId && new Date(d.until) > now).slice(-9)
    : []
  if (!event.unavailable) devices.push({ id: event.sessionId, platform: event.platform, lastSeen: now, until: new Date(+now + FRESH_MS) })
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
  return 'Please open Talio on your desktop if it isn’t already running. You’re still checked in.'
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
