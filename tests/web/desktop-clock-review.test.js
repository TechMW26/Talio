import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { apiMutate } from '@/hooks/useApiMutation'
import DesktopClockReview from '@/components/employees/DesktopClockReview'
import { DesktopRuleControl, DesktopRuleField, useDesktopRules } from '@/components/employees/DesktopClockControls'

jest.mock('@/hooks/useApiMutation', () => ({ apiMutate: jest.fn() }))
jest.mock('@/utils/toast', () => ({ success: jest.fn(), error: jest.fn() }))

beforeEach(() => jest.clearAllMocks())

function Directory() {
  const rules = useDesktopRules(['one', 'two'])
  return <>{['one', 'two'].map(id => <DesktopRuleControl key={id} name={id} employeeId={id} rules={rules} />)}</>
}

test('directory batches current rules, saves both switch directions and refreshes after a conflict', async () => {
  const rule = { employeeId: 'one', title: 'Video editor', scope: 'video', revision: null, decision: 'unreviewed' }
  apiMutate.mockResolvedValue({ rules: [rule, { ...rule, employeeId: 'two', decision: 'exception' }] })
  render(<Directory />)
  const toggle = await screen.findByRole('switch', { name: /for one/ })
  expect(apiMutate).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Exception')).toBeInTheDocument()
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  apiMutate.mockResolvedValueOnce({ review: { ...rule, revision: 'new', decision: 'required' } })
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
  apiMutate.mockResolvedValueOnce({ review: { ...rule, revision: 'off', decision: 'not-required' } })
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
  expect(apiMutate).toHaveBeenLastCalledWith('/api/employees/desktop-clock', {
    body: { action: 'save', employeeId: 'one', scope: 'video', revision: 'new', decision: 'not-required' },
  })
  apiMutate.mockRejectedValueOnce(new Error('Assignment changed'))
  fireEvent.click(toggle)
  expect(await screen.findByText('Unreviewed')).toBeInTheDocument()
})

test('edit dropdown saves the rule separately from employee details', async () => {
  const rule = { employeeId: 'one', title: 'Developer', scope: 'dev', revision: 'r', decision: 'required' }
  apiMutate.mockResolvedValueOnce({ rules: [rule] }).mockResolvedValueOnce({ review: { ...rule, decision: 'exception' } })
  render(<DesktopRuleField employeeId="one" />)
  const select = await screen.findByLabelText('Desktop required')
  fireEvent.change(select, { target: { value: 'exception' } })
  await waitFor(() => expect(select).toHaveValue('exception'))
  expect(apiMutate).toHaveBeenLastCalledWith('/api/employees/desktop-clock', {
    body: { action: 'save', employeeId: 'one', scope: 'dev', revision: 'r', decision: 'exception' },
  })
})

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
