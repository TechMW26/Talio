import React from 'react'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import TeamAttendancePage from '@/app/dashboard/attendance/team/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { MiraChatProvider, useMiraChat } from '@/contexts/MiraChatContext'
import { miraNavigationPath } from '@/lib/miraNavigation'

jest.mock('@/hooks/useAuthedSWR', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('@/lib/miraClientContext', () => ({ getMiraClientContext: () => ({}) }))
// jsdom has no canvas; only the decorative skeleton effect is stubbed.
jest.mock('ascii-reveal', () => ({ AsciiSkeleton: () => null, AsciiReveal: ({ children }) => children }))

const employee = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', firstName: 'Test', lastName: 'Person' }
const action = { type: 'view_attendance', fields: { employee: 'Test Person', month: '2026-12' } }
const navigation = { page: 'teamAttendance', employee, month: '2026-12' }
const wrapper = ({ children }) => <MiraChatProvider>{children}</MiraChatProvider>
const navigate = event => history.replaceState({}, '', miraNavigationPath(event.detail.page))
const originalFetch = global.fetch
afterEach(() => {
  window.removeEventListener('mira:navigate', navigate)
  history.replaceState({}, '', '/')
  localStorage.clear()
  useAuthedSWR.mockClear()
  global.fetch = originalFetch
})

test.each(['ready', 'error'])('chat waits for the authorized employee calendar, not the team list (%s)', async state => {
  localStorage.setItem('user', JSON.stringify({ role: 'admin' }))
  const head = { success: true }
  let records = { isLoading: true }
  const key = '/api/attendance?employeeId=' + employee._id + '&month=12&year=2026'
  useAuthedSWR.mockImplementation(url => {
    if (url === '/api/team/check-head') return { data: head }
    if (url === key) return records
    return {}
  })
  let finishList
  global.fetch = jest.fn(async url => {
    if (url.startsWith('/api/employees?')) return new Promise(resolve => { finishList = () => resolve({ json: async () => ({ success: true, data: [] }) }) })
    const payload = url === '/api/ai/mira-chat' ? { success: true, response: { message: 'Already open!', action } }
      : url === '/api/ai/mira-actions' ? { success: true, navigation } : { success: true, session: { _id: 'fixture' } }
    return { ok: true, json: async () => payload }
  })
  window.addEventListener('mira:navigate', navigate)
  const { result } = renderHook(useMiraChat, { wrapper })
  let pending
  await act(async () => { pending = result.current.sendMessage('Open Test Person’s attendance report') })
  expect(location.pathname).toBe('/dashboard/attendance/team')
  const page = render(<TeamAttendancePage />)
  await waitFor(() => expect(useAuthedSWR).toHaveBeenCalledWith(key, { keepPreviousData: false }))
  // Returning the paginated directory late must not reset a calendar selection.
  await act(async () => { finishList() })
  expect(result.current.isThinking).toBe(true)
  expect(result.current.messages.some(m => m.content === 'Already open!')).toBe(false)
  records = state === 'error' ? { error: new Error('Fixture') }
    : { data: { success: true, data: [{ date: '2026-12-16', status: 'present' }] } }
  page.rerender(<TeamAttendancePage />)
  await act(async () => { await pending })
  expect(screen.getByText('December 2026')).toBeInTheDocument()
  const receipt = result.current.messages.at(-1).data
  expect(receipt.actionResult.success).toBe(state === 'ready')
  expect(receipt.taskBank.tasks[0].status).toBe(state === 'ready' ? 'completed' : 'blocked')
  expect(receipt.message).toContain(state === 'ready' ? 'Days marked present: 1' : 'failed to load')
})
