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
