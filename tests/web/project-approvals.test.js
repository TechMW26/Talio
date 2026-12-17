import { fireEvent, render, screen } from '@testing-library/react'
import ApprovalsPage from '@/app/dashboard/projects/approvals/page'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import { downloadDocumentFile, fetchDocumentFile } from '@/lib/client/documentFile'

jest.mock('@/hooks/useAuthedSWR', () => jest.fn())
jest.mock('@/hooks/useApiMutation', () => jest.fn())
jest.mock('@/lib/notificationSounds', () => ({ playNotificationSound: jest.fn(), NotificationSoundTypes: {} }))
jest.mock('@/lib/client/documentFile', () => ({ downloadDocumentFile: jest.fn(), fetchDocumentFile: jest.fn() }))
jest.mock('@/utils/toast', () => ({ success: jest.fn(), error: jest.fn() }))
jest.mock('@/components/ui/AsciiLoading', () => ({ Skeleton: () => null }))
jest.mock('@/components/ui/MiraWriting', () => ({ withMiraWriting: component => component }))

const task = {
  _id: 'a', title: 'Look for visible issues', status: 'review', priority: 'high', updatedAt: '2026-12-16',
  description: 'Review the mobile layout', assignees: [{ user: { firstName: 'Sana' } }],
  attachments: [{ name: 'Notes.pdf', url: '/api/files/notes' }, { name: 'Unsafe', url: 'javascript:alert(1)' }],
  subtasks: [{ _id: 'm', title: 'Header', completed: true, comments: [{ _id: 'c', text: 'See https://example.com/proof', author: { firstName: 'Jay' } }] }],
}
const row = { _id: 'r', type: 'task_review', requestedBy: { firstName: 'Sam' }, project: { _id: 'p', name: 'Support' },
  status: 'pending', relatedTask: { _id: 'a', title: task.title, priority: task.priority }, reason: 'Please verify the changes' }
const completion = { ...row, _id: 'finish', source: 'completion', type: 'project_completion', relatedTask: null,
  reason: 'Ready to launch', completionSnapshot: { totalTasks: 3, completedTasks: 2, pendingTasks: 1 } }
const execute = jest.fn()
const mutate = jest.fn()
let detail, list
beforeEach(() => {
  jest.clearAllMocks()
  list = { data: [row, completion], stats: { pending: 2, approved: 1, rejected: 0 }, typeStats: { task_review: 1, project_completion: 1 } }
  detail = { data: { requestId: 'r', requestStatus: 'pending', data: task, history: [{ _id: 'h', type: 'task_review', status: 'rejected', comment: 'Check the contrast' }] }, mutate }
  useAuthedSWR.mockImplementation(key => key?.includes('?status=') ? { data: list, mutate } : key ? detail : {})
  useApiMutation.mockReturnValue({ execute })
})
const click = name => fireEvent.click(screen.getByRole('button', { name }))

test('evidence appears before a decision with a direct task link and safe file handling', () => {
  render(<ApprovalsPage />)
  expect(screen.getByText(task.description)).toBeVisible()
  expect(screen.getByText('Check the contrast')).toBeVisible()
  expect(screen.getByText('Sana')).toBeVisible()
  expect(screen.getByText('1 of 1 complete')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Open task' })).toHaveAttribute('href', '/dashboard/projects/p?task=a')
  expect(screen.getByRole('link', { name: /example.com/ })).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.getByText('Unsafe').closest('button,a')).toBeNull()
  click(/Notes.pdf/)
  expect(downloadDocumentFile).toHaveBeenCalledWith(expect.objectContaining({ url: '/api/files/notes' }))
  click('Approve')
  expect(execute).not.toHaveBeenCalled()
  click('Confirm approval')
  expect(execute).toHaveBeenCalledWith('/api/projects/approvals/r', { action: 'approve', expectedTaskUpdatedAt: task.updatedAt })
})

test('shows task proof links and only fetches an authenticated image when preview is requested', async () => {
  const image = { name: 'Preview.png', url: '/api/files/preview' }
  detail.data.data = { ...task, attachments: [image],
    comments: [{ _id: 'proof', author: { firstName: 'Sam' }, text: 'Review https://example.org/delivery' }],
    notes: [{ _id: 'note', title: 'Brief', content: 'Use the final copy.' }] }
  list.data = [{ ...row, metadata: { attachments: [image] } }]
  fetchDocumentFile.mockResolvedValueOnce(new Blob(['image'], { type: 'image/png' }))
  const { createObjectURL, revokeObjectURL } = URL
  URL.createObjectURL = jest.fn(() => 'blob:review')
  URL.revokeObjectURL = jest.fn()
  try {
    render(<ApprovalsPage />)
    expect(screen.getByRole('link', { name: /delivery/ })).toHaveAttribute('href', 'https://example.org/delivery')
    expect(screen.getByText('Use the final copy.')).toBeVisible()
    expect(fetchDocumentFile).not.toHaveBeenCalled()
    click(/Preview.png/)
    expect(fetchDocumentFile).toHaveBeenCalledWith(image.url)
    expect(await screen.findByAltText(image.name)).toHaveAttribute('src', 'blob:review')
    click(/Close preview/)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:review')
    expect(screen.queryByAltText(image.name)).toBeNull()
  } finally {
    Object.assign(URL, { createObjectURL, revokeObjectURL })
  }
})

test('rejects with reviewer feedback, valid status and selected milestones only', () => {
  render(<ApprovalsPage />)
  click('Reject')
  expect(screen.getByRole('button', { name: 'Confirm rejection' })).toBeDisabled()
  fireEvent.change(screen.getByPlaceholderText('What needs to change?'), { target: { value: 'Fix spacing' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Return task to' }), { target: { value: 'blocked' } })
  fireEvent.click(screen.getByLabelText('Header'))
  fireEvent.change(screen.getByLabelText('Feedback for Header'), { target: { value: 'Align logo' } })
  click('Confirm rejection')
  expect(execute).toHaveBeenCalledWith('/api/projects/approvals/r', expect.objectContaining({
    action: 'reject', comment: 'Fix spacing', newStatus: 'blocked', subtasksToUnmark: ['m'], subtaskComments: { m: 'Align logo' },
  }))
})

test('changes selection and uses the project workflow without sending task state', () => {
  render(<ApprovalsPage />)
  click('Reject')
  click(/Project completion.*Support/)
  expect(screen.queryByText(task.description)).toBeNull()
  expect(screen.getByText(/2 of 3 tasks complete/)).toBeVisible()
  expect(screen.queryByText('Confirm rejection')).toBeNull()
  click('Approve')
  click('Confirm approval')
  expect(execute).toHaveBeenCalledWith('/api/projects/p/approval', { action: 'approve', approvalId: 'finish', remark: '' })
})

test('priority filters task requests without allowing decisions on a hidden selection', () => {
  render(<ApprovalsPage />)
  const priority = screen.getByRole('combobox', { name: 'Filter by priority' })
  fireEvent.change(priority, { target: { value: 'high' } })
  expect(screen.getByText('1 request')).toBeVisible()
  expect(screen.getByText(task.description)).toBeVisible()
  fireEvent.change(priority, { target: { value: 'low' } })
  expect(screen.queryByText('Approve')).toBeNull()
  click('Clear filters')
  expect(priority).toHaveValue('all')
  expect(screen.getByText('2 requests')).toBeVisible()
})

test('search, type and status filters do not keep a different request actionable', () => {
  const { rerender } = render(<ApprovalsPage />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing here' } })
  expect(screen.queryByText('Approve')).toBeNull()
  click('Clear filters')
  fireEvent.change(screen.getByLabelText('Request type'), { target: { value: 'project_completion' } })
  expect(screen.queryByText(task.title)).toBeNull()
  list = { ...list, data: [{ ...row, status: 'approved', reviewedBy: { firstName: 'Alex' }, reviewerComment: 'Good work' }] }
  detail.data.requestStatus = 'approved'
  click(/Approved 1/)
  rerender(<ApprovalsPage />)
  expect(screen.getByText('Approved by Alex')).toBeVisible()
  expect(screen.getByText('Good work')).toBeVisible()
  expect(screen.queryByText('Approve')).toBeNull()
})

test.each([{ isLoading: true }, { error: Error('offline') }, { data: { requestId: 'wrong', data: task } }])('blocks decisions until this request loads', state => {
  detail = { ...state, mutate }
  render(<ApprovalsPage />)
  expect(screen.queryByText('Approve')).toBeNull()
  expect(screen.queryByText('Reject')).toBeNull()
  if (!state.isLoading) { click('Refresh request'); expect(mutate).toHaveBeenCalled() }
})

test('requires an explicit deletion confirmation and never shows a return status for deletion', () => {
  list.data = [{ ...row, type: 'task_deletion' }]
  render(<ApprovalsPage />)
  click('Reject')
  expect(screen.queryByRole('combobox', { name: 'Return task to' })).toBeNull()
  click('Cancel')
  click('Approve deletion')
  expect(screen.getByText(/removed from the project board/)).toBeVisible()
  expect(execute).not.toHaveBeenCalled()
  click('Confirm deletion')
  expect(execute).toHaveBeenCalledTimes(1)
})
