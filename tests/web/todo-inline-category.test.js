import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import CreateTodoModal from '@/app/dashboard/todo/components/CreateTodoModal'

jest.mock('@/utils/toast', () => ({ __esModule: true, default: { error: jest.fn(), success: jest.fn() } }))

beforeEach(() => {
  localStorage.setItem('token', 't')
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ success: true, data: { _id: 'c1', name: 'Work' } }) }))
})

test('a user with no categories can add one from the To-do form', async () => {
  const onCategoryCreated = jest.fn()
  render(<CreateTodoModal isOpen onClose={() => {}} onSuccess={() => {}} categories={[]} onCategoryCreated={onCategoryCreated} />)
  fireEvent.change(screen.getByLabelText('New category'), { target: { value: '  Work ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(onCategoryCreated).toHaveBeenCalledWith({ _id: 'c1', name: 'Work' }))
  const [url, init] = global.fetch.mock.calls[0]
  expect(url).toBe('/api/personal-todos/categories')
  expect(init.method).toBe('POST')
  expect(JSON.parse(init.body)).toEqual({ name: 'Work' })
})

test('with categories the add field stays hidden until asked for', () => {
  render(<CreateTodoModal isOpen onClose={() => {}} onSuccess={() => {}} categories={[{ _id: 'c1', name: 'Work' }]} />)
  expect(screen.queryByLabelText('New category')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '+ New category' }))
  expect(screen.getByLabelText('New category')).toBeTruthy()
})
