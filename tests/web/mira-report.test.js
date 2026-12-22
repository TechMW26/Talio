import { fireEvent, render, screen } from '@testing-library/react'
import MiraReport from '@/components/ui/MiraReport'

test('keeps rows distinct, compact and literal, with accessible controls for the full report', () => {
  const title = 'Fix: the menu (todo); [Review notes](https://example.test) for the entire dashboard'
  const people = [
    { name: 'Ira', tasks: [{ title, status: 'in-progress' }, { title: 'Second', status: 'review' }, { title: 'Third', status: 'blocked' }] },
    ...['Sol', 'Ali', 'Anu', 'Lee'].map(name => ({ name, tasks: [] })),
  ]
  render(<MiraReport data={{ message: 'unformatted text', reportNavigationError: 'Page unavailable',
    teamReport: { name: 'Design', memberCount: 5, openCount: 3, warning: 'Partial report', people } }} />)
  expect(screen.getByText('Partial report')).toBeVisible()
  expect(screen.getByText('Page unavailable')).toBeVisible()
  expect(screen.getByText('3 open tasks')).toBeVisible()
  expect(screen.queryByText('unformatted text')).toBeNull()
  expect(screen.queryByText(title)).toBeNull()
  fireEvent.click(screen.getByText('Full title'))
  expect(screen.getByText(title)).toBeVisible()
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.queryByText('Third')).toBeNull()
  fireEvent.click(screen.getByText('Show 1 more'))
  expect(screen.getByText('Third')).toBeVisible()
  expect(screen.queryByText('Lee')).toBeNull()
  fireEvent.click(screen.getByText('Show all 5 members'))
  expect(screen.getByText('Lee')).toBeVisible()
  expect(screen.getAllByText('0 tasks')).toHaveLength(4)
  fireEvent.click(screen.getByText('Show fewer members'))
  expect(screen.queryByText('Lee')).toBeNull()
})

test('supports historical Hindi rosters and safely falls back on an incomplete saved reply', () => {
  const message = 'टीम · 1 सदस्य\n2 खुले टास्क हैं। नाम और टास्क नीचे दिए हैं।\n- Ira: नमस्ते (स्वीकृति बाकी); Update; confirm (review)'
  const { rerender } = render(<MiraReport data={{ message }} />)
  expect(screen.getByText('स्वीकृति बाकी')).toBeVisible()
  expect(screen.getByText('Update; confirm')).toBeVisible()
  expect(screen.getByText('समीक्षा में')).toBeVisible()
  rerender(<MiraReport data={{ message: 'No access', teamReport: { name: 'X', memberCount: 1, people: [null], openCount: 0 } }} />)
  expect(screen.getByText('No access')).toBeVisible()
})

test('performance uses key-value cells and distinguishes no work from 0% completed', () => {
  const metrics = { start: '2026-12-01', end: '2026-12-22', total: 0, done: 0, progress: 0, review: 0, blocked: 0, overdue: 0 }
  render(<MiraReport data={{ teamReport: { name: 'QA', memberCount: 2, metrics } }} />)
  expect(screen.getByText('Completed').nextElementSibling).toHaveTextContent('0/0')
  expect(screen.getByText('Completion').nextElementSibling).toHaveTextContent('—')
})
