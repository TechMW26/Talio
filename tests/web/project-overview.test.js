import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SWRConfig } from 'swr'
import ProjectOverview from '@/components/projects/ProjectOverview'

jest.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({}) }))
jest.mock('@/components/ui/Loader', () => () => null)
jest.mock('@/components/profile/ProfileAvatar', () => () => null)
jest.mock('@/components/charts/FernlyVisuals', () => ({ FernlyGauge: () => null }))

const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

const response = body => ({ ok: body.success, json: async () => body })
const wrapper = ({ children }) => <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>

function showForecast(completionPrediction) {
  const data = {
    project: { completionPercentage: 0 }, memberAnalytics: [], completionPrediction,
    taskAnalytics: { statusDistribution: { completed: 0 }, total: 0, priorityDistribution: {} },
  }
  global.fetch = jest.fn()
    .mockResolvedValueOnce(response({ success: true, data, taskIndex: [{ title: 'Private task' }] }))
    .mockResolvedValueOnce(response({ success: true, insights: { oneLineVerdict: 'Start with the design review' } }))
  return render(<ProjectOverview projectId="project1" />, { wrapper })
}

test.each([[-22, '22 days late'], [1, '1 day early'], [0, 'On time']])('shows a signed variance of %i without duplicating the forecast', async (daysVariance, label) => {
  showForecast({ projectedDate: '2027-01-12', daysVariance, confidence: 50, message: 'Redundant projection' })
  expect(await screen.findByText(label)).toBeInTheDocument()
  expect(screen.getByText('50%')).toBeInTheDocument()
  expect(screen.queryByText('Redundant projection')).not.toBeInTheDocument()
})

test('retains the no-forecast reason and fetches smart insights only on demand', async () => {
  const { rerender } = showForecast({ status: 'yet-to-start', message: 'Add tasks to start tracking.' })
  expect(await screen.findByText('Add tasks to start tracking.')).toBeInTheDocument()
  expect(screen.queryByText('On time')).not.toBeInTheDocument()
  expect(global.fetch).toHaveBeenCalledTimes(1)
  const view = activeSection => rerender(<ProjectOverview projectId="project1" activeSection={activeSection} />)
  view('ai')
  expect(await screen.findByText('Start with the design review')).toBeInTheDocument()
  view('summary')
  view('ai')
  expect(global.fetch).toHaveBeenCalledTimes(2)
  expect(global.fetch).toHaveBeenLastCalledWith('/api/projects/project1/analytics', expect.objectContaining({ method: 'POST' }))
  expect(global.fetch.mock.calls[1][1].body).not.toContain('Private task')
})

const cachedReport = {
  success: true, insightVersion: 'a',
  savedInsight: { version: 'a', generatedAt: '2026-12-22T08:00:00Z', insights: { oneLineVerdict: 'Saved result' } },
  data: { project: { completionPercentage: 25 }, memberAnalytics: [],
    taskAnalytics: { total: 4, statusDistribution: { completed: 1 }, priorityDistribution: {} },
    completionPrediction: { projectedDate: null, message: 'No forecast.' } },
}

test('shows saved insights without AI, refreshes manually and renders immediately on remount before GET finishes', async () => {
  global.fetch = jest.fn()
    .mockResolvedValueOnce(response(cachedReport))
    .mockResolvedValueOnce(response({ success: true, source: 'ai', version: 'a', insights: { oneLineVerdict: 'Manual result' } }))
    .mockImplementationOnce(() => new Promise(() => {}))
  const view = <ProjectOverview projectId="saved" activeSection="ai" />
  const { rerender } = render(view, { wrapper })
  expect(await screen.findByText('Saved result')).toBeInTheDocument()
  expect(screen.getByText(/Analyzed/)).toBeInTheDocument()
  expect(global.fetch).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: /Refresh Insights/ }))
  expect(await screen.findByText('Manual result')).toBeInTheDocument()
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({ version: 'a', refresh: true })
  rerender(null)
  rerender(view)
  expect(screen.getByText('Manual result')).toBeInTheDocument()
  expect(global.fetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1)
})

test('reopening checks for changed project data and generates only for a new revision', async () => {
  global.fetch = jest.fn()
    .mockResolvedValueOnce(response(cachedReport))
    .mockResolvedValueOnce(response(cachedReport))
    .mockResolvedValueOnce(response({ ...cachedReport, insightVersion: 'b', savedInsight: null }))
    .mockResolvedValueOnce(response({ success: true, source: 'ai', version: 'b', insights: { oneLineVerdict: 'Changed task' } }))
  const view = section => <ProjectOverview projectId="changed" activeSection={section} />
  const { rerender } = render(view('ai'), { wrapper })
  expect(await screen.findByText('Saved result')).toBeInTheDocument()
  rerender(view('summary'))
  rerender(view('ai'))
  expect(screen.getByText('Saved result')).toBeInTheDocument()
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2))
  rerender(view('summary'))
  rerender(view('ai'))
  expect(await screen.findByText('Changed task')).toBeInTheDocument()
  expect(screen.queryByText('Saved result')).not.toBeInTheDocument()
  expect(JSON.parse(global.fetch.mock.calls[3][1].body)).toEqual({ version: 'b', refresh: false })
})

test('access denial on refresh hides the saved analysis', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(response(cachedReport))
    .mockResolvedValueOnce({ ok: false, status: 403 })
  render(<ProjectOverview projectId="denied" activeSection="ai" />, { wrapper })
  expect(await screen.findByText('Saved result')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Refresh Insights/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('project access')
  expect(screen.queryByText('Saved result')).not.toBeInTheDocument()
})

test('a non-JSON gateway timeout retains facts, retries manually, and keeps a good result on refresh failure', async () => {
  const data = {
    project: { completionPercentage: 67 }, memberAnalytics: [],
    taskAnalytics: { total: 3, overdueCount: 2, statusDistribution: { completed: 1 }, priorityDistribution: {} },
    completionPrediction: { projectedDate: '2027-01-21', daysVariance: -22 }
  }
  const gateway = { ok: false, status: 504, json: jest.fn(() => { throw new SyntaxError('Unexpected token A') }) }
  global.fetch = jest.fn()
    .mockResolvedValueOnce(response({ success: true, data }))
    .mockResolvedValueOnce(gateway)
    .mockResolvedValueOnce(response({ success: true, source: 'ai', insights: { healthScore: 42, oneLineVerdict: 'Resolve blockers first' } }))
    .mockResolvedValueOnce(response({ success: true, source: 'rules', insights: { summary: 'Fallback' } }))
  const view = section => <ProjectOverview projectId="p" activeSection={section} />
  const { rerender } = render(view('ai'), { wrapper })
  expect(await screen.findByText(/2 overdue tasks/)).toBeInTheDocument()
  expect(screen.getByText(/22 days late/)).toBeInTheDocument()
  expect(gateway.json).not.toHaveBeenCalled()
  rerender(view('summary'))
  rerender(view('ai'))
  expect(global.fetch).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Retry AI analysis' }))
  expect(await screen.findByText('Resolve blockers first')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Refresh Insights/ }))
  expect(await screen.findByText(/Refresh failed/)).toBeInTheDocument()
  expect(screen.getByText('Resolve blockers first')).toBeInTheDocument()
  expect(global.fetch).toHaveBeenCalledTimes(4)
})

test('combines forecast, work and milestones with project-wide filters and the full task dialog', async () => {
  const taskIndex = [
    { _id: '1', title: 'Publish release', status: 'completed', priority: 'low' },
    { _id: '2', title: 'Check design', status: 'qa', priority: 'high', deadline: 'soon', dueDate: '2027-01-02' },
    { _id: '3', title: 'Write tests', status: 'todo', priority: 'low', deadline: 'overdue', dueDate: '2026-12-03' },
  ]
  const data = {
    project: { completionPercentage: 67 }, memberAnalytics: [],
    completionPrediction: { projectedDate: '2027-01-12', daysVariance: -22 },
    taskAnalytics: {
      total: 3, overdueCount: 1, dueSoonCount: 1, statusDistribution: { completed: 1, todo: 1, qa: 1 },
      priorityDistribution: { high: 1, low: 2 }, subtaskStats: { total: 3, completed: 2, percentage: 67 },
    },
  }
  const task = { ...taskIndex[2], description: 'Full description' }
  const onTaskClick = jest.fn()
  global.fetch = jest.fn()
    .mockResolvedValueOnce(response({ success: true, data, taskIndex, statusLabels: { qa: 'QA check' } }))
    .mockResolvedValueOnce(response({ success: false }))
    .mockResolvedValueOnce(response({ success: true, data: task }))
  render(<ProjectOverview projectId="p" onTaskClick={onTaskClick} />, { wrapper })
  expect(await screen.findByText('22 days late')).toBeInTheDocument()
  expect(screen.getByText('2/3 · 67%')).toBeInTheDocument()
  expect(screen.queryByText('Publish release')).not.toBeInTheDocument()
  const click = name => fireEvent.click(screen.getByRole('button', { name }))
  click('Low 2')
  expect(screen.getByText('Publish release')).toBeInTheDocument()
  click('QA check 1')
  expect(screen.getByText('Check design')).toBeInTheDocument()
  expect(screen.queryByText('Write tests')).not.toBeInTheDocument()
  click('Overdue 1')
  expect(global.fetch).toHaveBeenCalledTimes(1)
  click(/Write tests/)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not open')
  expect(onTaskClick).not.toHaveBeenCalled()
  click(/Write tests/)
  await waitFor(() => expect(onTaskClick).toHaveBeenCalledWith(task))
  expect(global.fetch).toHaveBeenLastCalledWith('/api/projects/p/tasks/3', expect.anything())
})

test('compact overview limits the initial list and expands details without refetching', async () => {
  const taskIndex = Array.from({ length: 4 }, (_, i) => ({
    _id: String(i), title: 'Work item ' + (i + 1), status: 'todo', priority: 'high',
    deadline: i === 0 ? 'overdue' : null,
  }))
  const data = {
    project: { completionPercentage: 25 }, memberAnalytics: [], timelineAnalytics: { timeProgress: 40 },
    completionPrediction: { projectedDate: '2027-01-12', daysVariance: -22, confidence: 50 },
    taskAnalytics: {
      total: 4, overdueCount: 1, statusDistribution: { todo: 4 }, priorityDistribution: { high: 4 },
      subtaskStats: { total: 4, completed: 1, percentage: 25 },
    },
  }
  global.fetch = jest.fn().mockResolvedValue(response({ success: true, taskIndex, data }))
  const openInsights = jest.fn()
  const view = activeSection => <ProjectOverview projectId="compact" compact activeSection={activeSection}
    onTaskClick={jest.fn()} onOpenInsights={openInsights} />
  const { rerender } = render(view('summary'), { wrapper })
  expect(await screen.findByText('22 days late')).toBeInTheDocument()
  expect(screen.getAllByText(/Work item/)).toHaveLength(2)
  expect(screen.queryByLabelText('Filter tasks')).not.toBeInTheDocument()
  expect(screen.queryByText('Task trends')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'View all tasks & insights' }))
  expect(openInsights).toHaveBeenCalledTimes(1)
  rerender(view('delivery'))
  expect(screen.getByLabelText('Filter tasks')).toHaveValue('all')
  expect(screen.queryByText('Time elapsed')).not.toBeInTheDocument()
  expect(screen.queryByRole('group', { name: 'Analytics period' })).not.toBeInTheDocument()
  expect(screen.getAllByText(/Work item/)).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: /Show more/ }))
  expect(screen.getByText('Work item 4')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Filter tasks'), { target: { value: 'overdue' } })
  expect(screen.getByText('Work item 1')).toBeInTheDocument()
  expect(screen.queryByText('Work item 2')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('Progress details'))
  expect(await screen.findByText('Time elapsed')).toBeInTheDocument()
  rerender(view('summary'))
  expect(screen.getAllByText(/Work item/)).toHaveLength(2)
  expect(screen.queryByText('Time elapsed')).not.toBeInTheDocument()
  expect(global.fetch).toHaveBeenCalledTimes(1)
})

test('a finished compact project offers insights without an empty priority list', async () => {
  const data = {
    project: { completionPercentage: 100 }, memberAnalytics: [],
    completionPrediction: { projectedDate: null, daysVariance: 0, message: 'Waiting for review.' },
    taskAnalytics: { total: 1, statusDistribution: { completed: 1 }, priorityDistribution: {} },
  }
  global.fetch = jest.fn().mockResolvedValue(response({ success: true, data, taskIndex: [] }))
  render(<ProjectOverview projectId="finished" compact onOpenInsights={jest.fn()} />, { wrapper })
  expect(await screen.findByText('Waiting for review.')).toBeInTheDocument()
  expect(screen.queryByText('Up next')).not.toBeInTheDocument()
  expect(screen.queryByText('On time')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'View all tasks & insights' })).toBeEnabled()
})
