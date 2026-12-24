import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { apiMutate } from '@/hooks/useApiMutation'
import DesktopClockReview from '@/components/employees/DesktopClockReview'

jest.mock('@/hooks/useApiMutation', () => ({ apiMutate: jest.fn() }))
jest.mock('@/utils/toast', () => ({ success: jest.fn() }))

test('an AI suggestion cannot select or save a decision; an administrator can explicitly confirm', async () => {
  const review = { title: 'Video editor', scope: 'role', revision: null, decision: 'unreviewed' }
  apiMutate.mockImplementation(async (_, { body }) => ({ review, suggestion: body.action === 'suggest' ? 'desk' : undefined }))
  const onClose = jest.fn()
  render(<DesktopClockReview employee={{ _id: 'employee', firstName: 'Sample' }} onClose={onClose} />)
  expect(await screen.findByText('Video editor')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Suggest with AI'))
  expect(await screen.findByText('Likely desk job')).toBeInTheDocument()
  expect(screen.getByLabelText(/Clear review/)).toBeChecked()
  expect(screen.getByText('Save decision').closest('button')).toBeDisabled()
  expect(apiMutate).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByLabelText(/Confirm desk job/))
  fireEvent.click(screen.getByText('Save decision'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(apiMutate).toHaveBeenLastCalledWith('/api/employees/desktop-clock', {
    body: { employeeId: 'employee', action: 'save', decision: 'required', revision: null, scope: 'role' },
  })
})
