import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import FaceOnboarding from '@/components/attendance/FaceOnboarding'
import { faceRequest } from '@/lib/client/faceClock'

jest.mock('@/lib/client/faceClock', () => ({ faceRequest: jest.fn() }))
jest.mock('@/components/attendance/FaceScanner', () => ({ onResult }) => <button onClick={() => onResult({})}>Finish test</button>)

beforeEach(() => faceRequest.mockReset())

test('setup stays mandatory through Escape and an unsuccessful server recheck', async () => {
  faceRequest.mockResolvedValue({ required: true })
  render(<FaceOnboarding>Private dashboard</FaceOnboarding>)
  fireEvent.click(await screen.findByText(/Agree and continue/))
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByText('Finish test'))
  expect(await screen.findByText(/Agree and continue/)).toBeVisible()
  expect(screen.queryByText('Private dashboard')).toBeNull()
  faceRequest.mockResolvedValue({ required: false })
  fireEvent.focus(window)
  expect(await screen.findByText('Private dashboard')).toBeVisible()
})

test('failed checks offer retry and removal reopens the gate', async () => {
  faceRequest.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ required: false }).mockResolvedValue({ required: true })
  render(<FaceOnboarding>Private dashboard</FaceOnboarding>)
  fireEvent.click(await screen.findByText('Retry'))
  expect(await screen.findByText('Private dashboard')).toBeVisible()
  fireEvent(window, new Event('talio:face-changed'))
  await waitFor(() => expect(screen.queryByText('Private dashboard')).toBeNull())
  expect(screen.getByRole('dialog')).toBeVisible()
})
