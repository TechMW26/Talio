const versions = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
const listeners = new WeakMap()
const attemptKey = 'talio:desktop-update:attempt'
const lastPageKey = 'talio:desktop-update:last-page'
const pageLifetime = 24 * 60 * 60 * 1000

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

// Through 6.0.42 the Windows bridge runs a batch file that can wait forever.
// A renderer retry cannot replace that code in an already installed binary.
export function windowsInstallerUrl(version) {
  if (typeof version !== 'string' || !versions.test(version)) return null
  return 'https://github.com/TechMW26/Talio/releases/download/v' + version + '/Talio.Setup.' + version + '.exe'
}

export function supportsDesktopInstall(api, info) {
  return typeof api?.startUpdate === 'function' &&
    ((info?.platform === 'win32' && isNewerDesktopVersion('6.0.42', info.version)) ||
     (info?.platform === 'darwin' && isNewerDesktopVersion('6.0.2', info.version)))
}

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

function account() {
  const user = read('user')
  const id = user?._id || user?.userId
  return id && localStorage.getItem('token')
    ? JSON.stringify([user.databaseName || user.tenantId || user.companyId || '', id])
    : null
}

// Persist navigation only. Never replay auth parameters, form values,
// meeting links, arbitrary redirect URLs or actions after a restart.
function dashboardPath(path) {
  if (typeof path !== 'string' || !/^\/dashboard(?:[/?#]|$)/.test(path)) return null
  const url = new URL(path, location.origin)
  if (url.origin !== location.origin || !/^\/dashboard(?:\/[\w-]+)*\/?$/.test(url.pathname) ||
      /^\/dashboard\/(meetings\/room|whiteboard)(\/|$)/.test(url.pathname)) return null
  const params = new URLSearchParams()
  for (const [key, value] of url.searchParams) {
    if (/^(tab|page|view|filter|status|date|month|task|chat|chatId|projectId|employeeId|id)$/.test(key) &&
        /^[\w.:-]{1,100}$/.test(value)) params.set(key, value)
  }
  const hash = /^#[\w-]{1,100}$/.test(url.hash) ? url.hash : ''
  return url.pathname + (params.size ? '?' + params : '') + hash
}

function currentPage() {
  const owner = account()
  const path = dashboardPath(location.pathname + location.search + location.hash)
  if (!owner || !path) return null
  const top = document.querySelector('main.dashboard-page-canvas')?.scrollTop ?? window.scrollY
  return { owner, path, top, saved: Date.now() }
}

function validPage(page) {
  return page?.owner && page.owner === account() && page.saved <= Date.now() &&
    Date.now() - page.saved < pageLifetime && page.path && dashboardPath(page.path) === page.path
}

export function rememberDesktopPage() {
  try {
    const page = currentPage()
    if (page) localStorage.setItem(lastPageKey, JSON.stringify(page))
  } catch { /* Local storage can be unavailable during shutdown. */ }
}

export function takeUpdatedPage(current, updatedFrom) {
  // A native pre-launch update runs before the web layer can save an attempt.
  const attempt = read(attemptKey) || (isNewerDesktopVersion(updatedFrom, current)
    ? { version: current, page: read(lastPageKey) } : null)
  if (!attempt || !(current === attempt.version || isNewerDesktopVersion(attempt.version, current))) return null
  // The desktop launcher visits / before the app redirects to /dashboard.
  if (location.pathname === '/' || location.pathname === '/login') return null
  localStorage.removeItem(attemptKey)
  localStorage.removeItem(lastPageKey)
  if (location.pathname !== '/dashboard' || (location.search && location.search !== '?_auth=local') ||
      location.hash || !validPage(attempt.page)) return null
  return attempt.page
}

// An earlier app process started this exact update, yet Talio reopened on
// the same old version: the install did not finish. Forcing the same version
// again on every launch only closes the app over and over, so it is not
// started automatically again. A newer release starts normally.
export function previousInstallFailed(current, version, pageStart = performance.timeOrigin) {
  const last = read(attemptKey)
  return Boolean(last && last.version === version && last.current === current &&
    Number.isFinite(last.started) && last.started < pageStart)
}

export function clearDesktopUpdateAttempt() {
  try { localStorage.removeItem(attemptKey) } catch { /* Storage may be unavailable. */ }
}

export async function findDesktopUpdate(info, signal) {
  const response = await fetch('/api/desktop/min-version', {
    headers: { 'x-app-version': info.version, 'x-app-platform': info.platform }, cache: 'no-store', signal,
  })
  if (!response.ok) throw new Error('Update service unavailable')
  const { latestVersion, updatePlatforms } = await response.json()
  if (!versions.test(info.version) || !versions.test(latestVersion) ||
      !Array.isArray(updatePlatforms) || !updatePlatforms.includes(info.platform)) {
    throw new Error('No verified release for this platform')
  }
  return isNewerDesktopVersion(info.version, latestVersion) ? latestVersion : null
}

export async function startDesktopUpdate(api, current, version, automatic = false, coldStart = false) {
  if (!isNewerDesktopVersion(current, version)) throw new Error('Invalid update version')
  const last = read(attemptKey)
  const now = Date.now()
  // A saved return path is not proof of a running download. A fresh launch
  // must retry even if the old process exited just after acknowledging IPC.
  if (!automatic && last?.version === version && last.current === current &&
      now >= last.started && now - last.started < 12000) return false
  try {
    let page = currentPage()
    if (coldStart && (location.pathname === '/' || (page?.path === '/dashboard' && !page.top))) {
      const previous = read(lastPageKey)
      if (validPage(last?.page)) page = last.page
      else if (validPage(previous)) page = previous
    }
    localStorage.setItem(attemptKey, JSON.stringify({ current, version, started: now, page }))
  } catch { /* Storage quota must not prevent a mandatory update. */ }
  try {
    const result = await api.startUpdate(version)
    if (result === false || result?.success === false) throw new Error('Could not open the updater')
    return true
  } catch (error) {
    if (read(attemptKey)?.started === now) localStorage.removeItem(attemptKey)
    throw error
  }
}
