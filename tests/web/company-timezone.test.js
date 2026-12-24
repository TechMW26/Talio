import { render, screen, act } from '@testing-library/react'
import { CompanyTimezoneProvider, useCompanyTimezone } from '@/contexts/CompanyTimezoneContext'
import { formatClock } from '@/lib/timezone'

function Clock() {
  const zone = useCompanyTimezone()
  return <time>{formatClock('2026-12-24T12:30:00Z', zone)}</time>
}

test('the dashboard refreshes its company clock on HR saves and clears it on logout', async () => {
  const originalFetch = global.fetch
  localStorage.setItem('token', 'fixture')
  let timezone = 'America/New_York'
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ success: true, data: { timezone } }) }))
  try {
    const view = render(<CompanyTimezoneProvider><Clock /></CompanyTimezoneProvider>)
    expect(await screen.findByText('07:30 AM')).toBeVisible()
    expect(global.fetch).toHaveBeenCalledWith('/api/company/settings?clock=1', expect.objectContaining({
      headers: { Authorization: 'Bearer fixture' }, cache: 'no-store',
    }))
    timezone = 'Asia/Tokyo'
    await act(async () => { window.dispatchEvent(new Event('talio:company-settings-saved')) })
    expect(screen.getByText('09:30 PM')).toBeVisible()
    localStorage.removeItem('token')
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'token' })) })
    expect(screen.getByText('06:00 PM')).toBeVisible()
    view.unmount()
  } finally {
    localStorage.removeItem('token')
    global.fetch = originalFetch
  }
})
