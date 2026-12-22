/**
 * @jest-environment-options {"url":"https://app.talio.in/"}
 */
jest.mock('@heroui/react', () => ({ Button: ({ children }) => children }))

import { shouldRestrictWebAccess } from '@/components/WebAccessRestriction'

const FLAG = 'NEXT_PUBLIC_ALLOW_WEB_DASHBOARD_IN_DEV'
const originalNodeEnv = process.env.NODE_ENV

beforeEach(() => {
  window.matchMedia = jest.fn(() => ({ matches: false }))
  localStorage.setItem('user', JSON.stringify({ role: 'employee', firstName: 'Asha' }))
})

afterEach(() => {
  jest.restoreAllMocks()
  delete window.TalioNative
  delete window.talioDesktop
  process.env.NODE_ENV = originalNodeEnv
  delete process.env[FLAG]
  localStorage.clear()
})

const webView = 'Mozilla/5.0 (Linux; Android 15; K; wv) AppleWebKit/537.36 Version/4.0 Chrome/131.0 Mobile Safari/537.36'
const apk = webView + ' TalioMobile/Android'

test('the Android APK reaches the dashboard before shell initialization and on subsequent routes', () => {
  process.env.NODE_ENV = 'production'
  jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(apk)
  window.TalioNative = { postMessage: jest.fn() }
  for (const path of ['/dashboard', '/dashboard/projects', '/dashboard/mail']) {
    window.history.replaceState({}, '', path)
    expect(shouldRestrictWebAccess()).toBe(false)
  }
  expect(window.TalioNative.postMessage).not.toHaveBeenCalled()
  window.history.replaceState({}, '', '/')
})

test.each([
  ['Android Chrome', 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile Safari/537.36', undefined],
  ['another WebView', webView, undefined],
  ['bridge alone', webView, { postMessage: jest.fn() }],
  ['user agent alone', apk, undefined],
  ['unusable bridge', apk, { postMessage: true }],
  ['similar token', apk + 'Other', { postMessage: jest.fn() }],
])('retains the employee browser block for %s', (_, userAgent, bridge) => {
  process.env.NODE_ENV = 'production'
  jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  window.TalioNative = bridge
  expect(shouldRestrictWebAccess()).toBe(true)
})

test('desktop and installed PWA access still work independently of Android', () => {
  process.env.NODE_ENV = 'production'
  window.talioDesktop = { isDesktopApp: true }
  expect(shouldRestrictWebAccess()).toBe(false)
  delete window.talioDesktop
  window.matchMedia = query => ({ matches: query === '(display-mode: standalone)' })
  expect(shouldRestrictWebAccess()).toBe(false)
})

test('non-admin users are still sent to the app download screen by default', () => {
  process.env.NODE_ENV = 'development'
  expect(shouldRestrictWebAccess()).toBe(true)
})

test('the dev flag lifts the web block while NODE_ENV=development', () => {
  process.env.NODE_ENV = 'development'
  process.env[FLAG] = 'true'
  expect(shouldRestrictWebAccess()).toBe(false)
})

test('production ignores the dev flag', () => {
  process.env.NODE_ENV = 'production'
  process.env[FLAG] = 'true'
  expect(shouldRestrictWebAccess()).toBe(true)
})

test('admins stay unrestricted regardless of the flag', () => {
  process.env.NODE_ENV = 'production'
  localStorage.setItem('user', JSON.stringify({ role: 'admin', firstName: 'Admin' }))
  expect(shouldRestrictWebAccess()).toBe(false)
})

test('employees can open only the Gmail connect page in a browser', () => {
  process.env.NODE_ENV = 'production'
  window.history.pushState({}, '', '/dashboard/mail?desktopConnect=1')
  expect(shouldRestrictWebAccess()).toBe(false)
  window.history.pushState({}, '', '/dashboard/mail?connected=true')
  expect(shouldRestrictWebAccess()).toBe(false)
  window.history.pushState({}, '', '/dashboard/mail')
  expect(shouldRestrictWebAccess()).toBe(true)
  window.history.pushState({}, '', '/dashboard/leave?desktopConnect=1')
  expect(shouldRestrictWebAccess()).toBe(true)
  window.history.pushState({}, '', '/')
})
