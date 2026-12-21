jest.mock('next/server', () => ({
  NextResponse: {
    next: jest.fn((options = {}) => ({ type: 'next', options })),
    json: jest.fn((body, options = {}) => ({ type: 'json', body, options })),
    redirect: jest.fn((url, options = {}) => ({ type: 'redirect', url, options, cookies: { delete: jest.fn() } })),
  },
}))
jest.mock('jose', () => ({ jwtVerify: jest.fn() }))

import { jwtVerify } from 'jose'
import { middleware } from '@/middleware'

const pageRequest = (path, token) => {
  const url = new URL(`https://app.talio.in${path}`)
  return {
    method: 'GET',
    headers: new Headers(),
    cookies: { get: name => (name === 'token' && token ? { value: token } : undefined) },
    nextUrl: { pathname: url.pathname, search: url.search, searchParams: url.searchParams },
    url: url.toString(),
  }
}

beforeAll(() => { process.env.JWT_SECRET = 'middleware-test-secret-with-at-least-32-characters' })

describe('signing in from the Gmail connect page comes back to it', () => {
  test('not signed in on the connect page: login remembers the connect page', async () => {
    const response = await middleware(pageRequest('/dashboard/mail?desktopConnect=1'))
    expect(response.type).toBe('redirect')
    expect(`${response.url.pathname}${response.url.search}`).toBe('/login?next=mail-connect')
  })

  test('expired token on the connect page: login remembers the connect page', async () => {
    jwtVerify.mockRejectedValueOnce(new Error('expired'))
    const response = await middleware(pageRequest('/dashboard/mail?desktopConnect=1', 'expired-token'))
    expect(`${response.url.pathname}${response.url.search}`).toBe('/login?next=mail-connect')
  })

  test('any other dashboard page still goes to plain login', async () => {
    const response = await middleware(pageRequest('/dashboard/leave'))
    expect(`${response.url.pathname}${response.url.search}`).toBe('/login')
  })
})

describe.each([
  ['/dashboard/hrms', '/dashboard/employees'],
  ['/dashboard/hierarchy', '/dashboard'],
])('legacy dashboard link %s', (link, destination) => {
  test('resolves before rendering for a verified session, without forwarding unrelated parameters', async () => {
    jwtVerify.mockResolvedValueOnce({ payload: { userId: 'employee' } })
    const response = await middleware(pageRequest(link + '?next=https://example.com', 'valid-' + link))
    expect(response.type).toBe('redirect')
    expect(response.url.href).toBe('https://app.talio.in' + destination)
    expect(response.options.status).toBe(307)
  })

  test('keeps local session verification on the destination, without a second redirect', async () => {
    const response = await middleware(pageRequest(link + '?_auth=local&unused=1'))
    expect(response.type).toBe('redirect')
    expect(response.url.href).toBe('https://app.talio.in' + destination + '?_auth=local')
    expect((await middleware(pageRequest(response.url.pathname + response.url.search))).type).toBe('next')
  })

  test('still requires login for a missing or invalid session', async () => {
    expect((await middleware(pageRequest(link))).url.pathname).toBe('/login')
    jwtVerify.mockRejectedValueOnce(new Error('expired'))
    const response = await middleware(pageRequest(link + '?_auth=local', 'expired-' + link))
    expect(response.url.pathname).toBe('/login')
    expect(response.cookies.delete).toHaveBeenCalledWith('token')
  })

  test('does not catch other pages or redirect form submissions', async () => {
    expect((await middleware(pageRequest(link + '-other?_auth=local'))).type).toBe('next')
    expect((await middleware({ ...pageRequest(link + '?_auth=local'), method: 'POST' })).type).toBe('next')
  })
})
