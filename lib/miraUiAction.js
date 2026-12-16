import { miraAppPath, miraRecordTarget } from './miraAppRoutes'

// Bounded navigation controls only. Business mutations use authenticated server actions.
export function validateMiraUiAction(action) {
  if (action?.type !== 'ui_action') return null
  const operation = action.fields?.operation
  if (['scroll_up', 'scroll_down'].includes(operation)) return { type: 'ui_action', fields: { operation } }
  const target = action.fields?.target
  if (operation === 'click' && typeof target === 'string' && target.trim().length > 0 && target.length <= 100) return { type: 'ui_action', fields: { operation, target: target.trim() } }
  return null
}

const normalize = text => String(text || '').trim().replace(/\s+/g, ' ').toLowerCase()
const label = el => (el.dataset.miraLabel || el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 150)
const controlIds = new WeakMap()
let nextControlId = 0
function controlId(element) {
  if (!controlIds.has(element)) controlIds.set(element, `ui-${++nextControlId}`)
  return controlIds.get(element)
}
function visibleControl(el) {
  if (!el?.isConnected || el.closest('[aria-hidden="true"], [inert], .mira-workspace, [data-mira-private], [data-testid="mira-page-glow"]') || !el.getClientRects().length) return false
  const style = getComputedStyle(el)
  return style.visibility !== 'hidden' && style.display !== 'none'
}

// Inventory all visible UI affordances, but distinguish executable navigation
// from form submission/business mutations. Never include input values.
export function getMiraUiContext() {
  const dialog = [...document.querySelectorAll('[role="dialog"],dialog[open]')].find(visibleControl)
  const root = dialog || document
  const controls = [...root.querySelectorAll('a[href],button,[role="tab"],[data-mira-control="navigation"],input:not([type="password"]),select,textarea')].filter(visibleControl).map(el => {
    const name = label(el) || el.getAttribute('placeholder') || el.getAttribute('name') || ''
    if (!name || el.closest('[data-sensitive], [autocomplete="current-password"], [autocomplete="new-password"]')) return null
    const rect = el.getBoundingClientRect()
    const url = el.tagName === 'A' ? new URL(el.href) : null
    const href = url ? url.origin === location.origin && miraAppPath(url.pathname + url.search) : miraAppPath(el.dataset.miraHref)
    const executable = isMiraNavigationControl(el)
    return { id: controlId(el), label: name.slice(0, 100), role: el.getAttribute('role') || el.tagName.toLowerCase(), executable, disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true', region: el.closest('header') ? 'header' : el.closest('nav,aside') ? 'sidebar' : dialog ? 'dialog' : 'page', inViewport: rect.bottom > 0 && rect.top < innerHeight, ...(executable && href ? { href } : {}) }
  }).filter(Boolean).sort((a, b) => Number(b.inViewport) - Number(a.inViewport)).slice(0, 70)
  return { dialog: Boolean(dialog), controls }
}

export function isMiraNavigationControl(el) {
  if (!visibleControl(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') return false
  const style = getComputedStyle(el)
  if (style.visibility === 'hidden' || style.display === 'none') return false
  if (el.tagName === 'A') {
    const url = new URL(el.href, location.href)
    return url.origin === location.origin && Boolean(miraAppPath(url.pathname + url.search)) && !el.hasAttribute('download') && (!el.target || el.target === '_self')
  }
  // Never let model-generated coordinates bypass this navigation-only boundary.
  if (el.dataset.miraHref) return Boolean(miraAppPath(el.dataset.miraHref)) && el.dataset.miraControl === 'navigation'
  return el.getAttribute('data-mira-control') === 'navigation' || el.getAttribute('role') === 'tab' || /^(view|open|details|next|previous|back|close|cancel|list|pipeline|pending|completed|all)(\b|$)/i.test(label(el))
}

export async function executeMiraUiAction(action, { resolveSnapshot, searchNavigation, signal } = {}) {
  const valid = validateMiraUiAction(action)
  if (!valid) return { success: false, message: 'That page interaction is not supported.' }
  const root = document.querySelector('main') || document.body
  const { operation, target } = valid.fields
  if (operation.startsWith('scroll_')) {
    const scroller = [...root.querySelectorAll('*'), root].find(el => el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY)) || document.scrollingElement
    scroller.scrollBy({ top: (operation === 'scroll_down' ? 1 : -1) * Math.max(200, scroller.clientHeight * 0.7), behavior: 'smooth' })
    window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: operation === 'scroll_down' ? 'Scrolling down' : 'Scrolling up', phase: 'done', target: scroller } }))
    return { success: true, message: operation === 'scroll_down' ? 'Scrolled down.' : 'Scrolled up.' }
  }
  const page = location.href
  const dialog = [...document.querySelectorAll('[role="dialog"],dialog[open]')].find(visibleControl)
  const candidates = [...(dialog || document).querySelectorAll('a[href],button,[role="tab"],[data-mira-control="navigation"]')].filter(isMiraNavigationControl)
  const matches = candidates.filter(el => controlId(el) === target || normalize(label(el)) === normalize(target))
  let element = matches.length === 1 ? matches[0] : null
  let snapshotLabel
  let snapshotHref
  if (!element && resolveSnapshot && !signal?.aborted) {
    // A fresh, bounded DOM snapshot keeps the model grounded to actual controls.
    const visible = candidates.filter(el => {
      const rect = el.getBoundingClientRect()
      return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth
    }).slice(0, 80)
    const hrefs = visible.map(el => el.getAttribute('href'))
    const controls = visible.map((el, index) => {
      const r = el.getBoundingClientRect()
      return { id: String(index), label: label(el), role: el.getAttribute('role') || el.tagName.toLowerCase(), bounds: { x: r.x, y: r.y, width: r.width, height: r.height } }
    })
    if (controls.length) {
      window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: 'Inspecting page navigation', phase: 'working' } }))
      try {
        const id = await resolveSnapshot({ target, page: location.pathname, controls })
        const index = controls.findIndex(control => control.id === id)
        if (index >= 0) { element = visible[index]; snapshotLabel = controls[index].label; snapshotHref = hrefs[index] }
      } catch { /* Leave the current page untouched when inspection fails. */ }
      if (!element) window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: 'Navigation not found', phase: 'done' } }))
    }
  }
  if (!element && !matches.length && !dialog && searchNavigation && !signal?.aborted && location.href === page) {
    window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: 'Searching Talio navigation', phase: 'working' } }))
    try {
      const pages = await searchNavigation(target)
      if (!signal?.aborted && location.href === page && pages?.length) {
        return { success: false, navigationRecovery: true, message: 'The control is not on this page. AI Search found accessible pages.', pages }
      }
    } catch { /* Do not claim navigation succeeded when search is unavailable. */ }
    finally { window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: 'Navigation search finished', phase: 'done' } })) }
  }
  if (!element) return { success: false, message: matches.length ? 'More than one control matches. Please specify which one.' : 'I could not find a matching navigation control or accessible page. Which page should I open?' }
  const selectedLabel = snapshotLabel || label(element)
  const href = snapshotLabel !== undefined ? snapshotHref : element.getAttribute('href')
  const recordPath = element.dataset.miraHref
  element.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: `Opening ${selectedLabel}`, phase: 'working', target: element } }))
  await new Promise(resolve => setTimeout(resolve, 320))
  if (signal?.aborted || location.href !== page || !isMiraNavigationControl(element) || label(element) !== selectedLabel || element.getAttribute('href') !== href || element.dataset.miraHref !== recordPath) {
    window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: 'Page changed', phase: 'done' } }))
    return { success: false, message: 'The page changed or the request was cancelled. Please try again.' }
  }
  element.click()
  window.dispatchEvent(new CustomEvent('mira:activity', { detail: { label: `Selected ${selectedLabel}`, phase: 'click', target: element } }))
  const path = href ? new URL(href, page) : null
  const destination = miraAppPath(path ? path.pathname + path.search : element.dataset.miraHref)
  if (destination) {
    const arrived = await waitForMiraPage(destination, signal)
    return { success: arrived, verified: arrived, message: arrived ? 'Requested page opened.' : 'The requested view did not load.' }
  }
  return { success: true, message: `Selected ${selectedLabel}.` }
}

// Metadata alone does not prove images can be downloaded and displayed.
// The component may live in a separate PiP document, so use an in-memory
// callback scoped to this one reply rather than querying the main DOM.
export function waitForMiraPreview(count, signal, render) {
  signal.throwIfAborted()
  return new Promise(resolve => {
    const failures = new Set()
    const finish = ok => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      resolve(ok)
    }
    const stop = () => finish(false)
    const timer = setTimeout(stop, 12000)
    signal.addEventListener('abort', stop, { once: true })
    render((id, loaded) => {
      if (loaded) finish(true)
      else if (failures.add(id).size >= count) finish(false)
    })
  })
}

// The team directory mounting does not mean the requested report is open.
// Dispatch only until the page accepts the selection, never over a user's
// subsequent Back/month change. Wait for the matching SWR result to render.
export async function openMiraAttendanceCalendar(target, signal, hindi = false) {
  const { employee, month } = target
  const deadline = Date.now() + 15000
  let accepted = false
  while (!signal?.aborted && location.pathname === '/dashboard/attendance/team' && Date.now() < deadline) {
    if (!accepted) accepted = !window.dispatchEvent(new CustomEvent('mira:attendance', { cancelable: true, detail: target }))
    const calendar = document.querySelector('[data-mira-calendar]')?.dataset
    if (accepted && calendar?.miraCalendar === employee._id && calendar.month === month) {
      if (calendar.state === 'failed') return { success: false, message: hindi ? 'कैलेंडर खुला, लेकिन हाज़िरी के रिकॉर्ड लोड नहीं हुए।' : 'The attendance calendar opened, but its records failed to load. Please retry.' }
      if (calendar.state === 'ready') {
        const name = [employee.firstName, employee.lastName].filter(Boolean).join(' ')
        const summary = hindi
          ? (Number(calendar.records) ? 'उपस्थित दर्ज दिन: ' + calendar.present + '।' : 'इस महीने के लिए कोई हाज़िरी रिकॉर्ड नहीं मिला।')
          : (Number(calendar.records) ? 'Days marked present: ' + calendar.present + '.' : 'No attendance records were returned for this month.')
        return { success: true, verified: true, message: name + ' · ' + month + '. ' + summary }
      }
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  signal?.throwIfAborted()
  return { success: false, message: 'I could not verify the selected employee and month in Team Attendance. Please check access or retry.' }
}

export function miraDestinationReady(path) {
  if (!miraAppPath(path)) return false
  const expected = new URL(path, location.origin)
  if (expected.pathname === '/dashboard/chat' && document.querySelector('[data-mira-chat-open="true"]')) return true
  if (location.pathname !== expected.pathname || expected.search && location.search !== expected.search) return false
  const target = miraRecordTarget(path)
  const present = (attr, value) => [...document.querySelectorAll('[data-mira-' + attr + ']')].some(el =>
    el.getAttribute('data-mira-' + attr) === value && !el.closest('[hidden],[aria-hidden="true"],[inert],.mira-workspace'))
  if (target?.id && !present('record', target.id)) return false
  if (target?.task && !present('task', target.task)) return false
  for (const name of ['tab', 'status']) {
    const value = expected.searchParams.get(name)
    if (value && !present(name, value)) return false
  }
  return !document.querySelector('main > [aria-busy="true"], main [data-mira-load-error]')
}

export async function waitForMiraPage(path, signal, retry) {
  if (!miraAppPath(path)) return false
  const initial = location.href
  const deadline = Date.now() + 20000
  let canRetry = Boolean(retry) && location.pathname !== path.split('?')[0] && path !== '/dashboard/chat'
  while (Date.now() < deadline && !signal?.aborted) {
    if (miraDestinationReady(path)) {
      await new Promise(resolve => setTimeout(resolve, 180))
      return !signal?.aborted && miraDestinationReady(path)
    }
    if (location.href !== initial && location.pathname !== path.split('?')[0]) return false
    // Only retry a lost router transition. Never replay a click, a data
    // mutation or a rejected route after a redirect or user navigation.
    if (location.href !== initial) canRetry = false
    if (canRetry && !signal?.aborted && Date.now() >= deadline - 17000) {
      canRetry = false
      retry()
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return false
}
