import { render, screen, fireEvent } from '@testing-library/react'
import FaceClockTab from '@/components/settings/FaceClockTab'
import { faceRequest } from '@/lib/client/faceClock'

jest.mock('@/lib/client/faceClock', () => ({ faceRequest: jest.fn() }))

const status = { admin: true, enabled: true, path: '/clock/studio' }
const overview = { workplaces: [{ name: 'East', start: '08:00', end: '17:00', workingDays: ['monday'], timezone: 'Asia/Tokyo',
  mode: 'Strict', grace: 0, sites: [{ name: 'Studio', radius: 50, shared: true }] }] }

beforeEach(() => {
  faceRequest.mockImplementation(async ({ action }) => ({ status, overview, issue: { code: 'ABCD' } })[action])
})

test('shows company settings, copies only the URL and links to the editors', async () => {
  const onSelect = jest.fn()
  const writeText = jest.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  render(<FaceClockTab onSelect={onSelect} />)
  expect(await screen.findByText('East')).toBeInTheDocument()
  expect(screen.getByText('08:00 – 17:00')).toBeInTheDocument()
  expect(screen.getByText(/Studio · 50 m/)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Create pairing code'))
  expect(await screen.findByText('ABCD')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Copy URL'))
  expect(await screen.findByText('URL copied.')).toBeInTheDocument()
  expect(writeText).toHaveBeenCalledWith(window.location.origin + '/clock/studio')
  fireEvent.click(screen.getByText('Edit hours'))
  fireEvent.click(screen.getByText('Manage locations'))
  expect(onSelect.mock.calls).toEqual([['company'], ['geofencing']])
})

test('selects the URL for manual copying when clipboard access is not available', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
  render(<FaceClockTab />)
  fireEvent.click(await screen.findByText('Copy URL'))
  expect(await screen.findByText(/Copy the selected URL/)).toBeInTheDocument()
  const field = screen.getByLabelText('Organisation clock URL')
  expect(field.selectionEnd - field.selectionStart).toBe(field.value.length)
})
