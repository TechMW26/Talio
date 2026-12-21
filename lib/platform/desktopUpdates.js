const versions = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
const listeners = new WeakMap()
const pauseKey = 'talio:desktop-update:pause'

export function isNewerDesktopVersion(current, latest) {
  if (typeof current !== 'string' || typeof latest !== 'string' ||
      !versions.test(current) || !versions.test(latest)) return false
  const installed = current.split('.').map(Number)
  const target = latest.split('.').map(Number)
  const difference = target.findIndex((part, index) => part !== installed[index])
  return difference !== -1 && target[difference] > installed[difference]
}

// Shipped preloads offer removeAllListeners, not an individual unsubscribe.
// Keep one native listener per bridge and only detach our own React callbacks.
export function subscribeToDesktopUpdates(api, callback) {
  if (!api?.onUpdateStatus) return () => {}
  let subscribers = listeners.get(api)
  if (!subscribers) {
    subscribers = new Set()
    api.onUpdateStatus(data => subscribers.forEach(handle => handle(data)))
    listeners.set(api, subscribers)
  }
  subscribers.add(callback)
  return () => subscribers.delete(callback)
}

export function pauseDesktopUpdate(version, duration = 60 * 60 * 1000) {
  try {
    localStorage.setItem(pauseKey, JSON.stringify({ version, until: Date.now() + duration }))
    return true
  } catch {
    return false
  }
}

export function isUpdatePaused(version) {
  try {
    const pause = JSON.parse(localStorage.getItem(pauseKey) || 'null')
    return pause?.version === version && pause.until > Date.now()
  } catch {
    return true
  }
}

export async function findDesktopUpdate(info, signal) {
  const response = await fetch('/api/desktop/min-version', {
    headers: { 'x-app-version': info.version }, cache: 'no-store', signal,
  })
  if (!response.ok) return null
  const { latestVersion, updatePlatforms } = await response.json()
  if (!isNewerDesktopVersion(info.version, latestVersion) ||
      !Array.isArray(updatePlatforms) || !updatePlatforms.includes(info.platform)) return null
  return latestVersion
}

export async function startDesktopUpdate(api, current, version, automatic = false) {
  if (!isNewerDesktopVersion(current, version)) throw new Error('Invalid update version')
  // If the installer exits back into the old version, avoid a restart loop.
  const saved = pauseDesktopUpdate(version, 24 * 60 * 60 * 1000)
  if (automatic && !saved) throw new Error('Automatic update unavailable')
  const result = await api.startUpdate(version)
  if (result?.success === false) throw new Error('Could not open the updater')
}
