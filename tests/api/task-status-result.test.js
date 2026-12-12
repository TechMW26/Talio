import { taskStatusResult } from '@/lib/taskStatusConfig'

describe('taskStatusResult', () => {
  test('assignee completion that the server holds for review is shown as review', () => {
    expect(taskStatusResult('completed', 'review')).toEqual({ status: 'review', sentForReview: true, message: 'Sent to the project head for approval' })
  })
  test('a head completing a task stays completed', () => {
    expect(taskStatusResult('completed', 'completed')).toEqual({ status: 'completed', sentForReview: false, message: null })
  })
  test('falls back to the requested status when the server does not return one', () => {
    expect(taskStatusResult('in-progress', undefined).status).toBe('in-progress')
  })
})
