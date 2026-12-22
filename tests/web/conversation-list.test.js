import { fireEvent, render, screen } from '@testing-library/react'
import ConversationList, { withLatestMessage } from '@/components/chat/ConversationList'

const direct = {
  _id: 'one', participants: [{ _id: 'me', firstName: 'Me' }, { _id: 'you', firstName: 'Sam', lastName: 'Lee' }],
  lastMessage: 'Ready for review',
}
const group = { _id: 'two', isGroup: true, name: 'Team', lastMessage: { fileName: 'brief.pdf' } }
const props = { chats: [direct, group], employeeId: 'me', unread: { one: 3 } }

test('renders API text and file previews, and selects the original conversation', () => {
  const onSelect = jest.fn()
  render(<ConversationList {...props} onSelect={onSelect} />)
  expect(screen.getByText('brief.pdf')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /Sam Lee.*Ready for review.*3 unread/ }))
  expect(onSelect).toHaveBeenCalledWith(direct)
})

test('combines unread and group filters with search and resets empty results', () => {
  render(<ConversationList {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'Unread' }))
  expect(screen.queryByText('Team')).toBeNull()
  fireEvent.change(screen.getByLabelText('Search conversations'), { target: { value: ' REVIEW ' } })
  expect(screen.getByText('Sam Lee')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Groups' }))
  expect(screen.getByText('No matching conversations')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Show all chats' }))
  expect(screen.getByText('Team')).toBeVisible()
  expect(screen.getByText('Sam Lee')).toBeVisible()
})

test('a new message moves a known thread to the top without duplicating it', () => {
  const message = { content: 'New plan', createdAt: '2026-02-03T16:00:00Z' }
  const updated = withLatestMessage(props.chats, 'two', message)
  expect(updated).toEqual([{ ...group, lastMessage: message.content, lastMessageAt: message.createdAt }, direct])
  expect(withLatestMessage(updated, 'unknown', message)).toBe(updated)
})

test('distinguishes loading, retry and first conversation states', () => {
  const retry = jest.fn(), onNew = jest.fn()
  const { rerender } = render(<ConversationList chats={[]} loading />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading')
  rerender(<ConversationList chats={[]} error retry={retry} />)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(retry).toHaveBeenCalledTimes(1)
  rerender(<ConversationList chats={[]} onNew={onNew} />)
  fireEvent.click(screen.getByRole('button', { name: 'Start a chat' }))
  expect(onNew).toHaveBeenCalledTimes(1)
})
