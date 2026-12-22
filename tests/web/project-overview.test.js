import React from 'react'
import { render, screen } from '@testing-library/react'
import ProjectOverview from '@/components/projects/ProjectOverview'

jest.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({}) }))
jest.mock('@/contexts/AILoadingContext', () => ({
  useAILoading: () => ({ startAILoading: jest.fn(), stopAILoading: jest.fn() }),
}))
jest.mock('@/components/ui/Loader', () => () => null)
jest.mock('@/components/profile/ProfileAvatar', () => () => null)
jest.mock('@/components/charts/FernlyVisuals', () => ({ FernlyGauge: () => null }))

const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

function showForecast(completionPrediction) {
  const data = {
    project: { completionPercentage: 0 }, memberAnalytics: [], completionPrediction,
    taskAnalytics: { statusDistribution: { completed: 0 }, total: 0, priorityDistribution: {} },
  }
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ json: async () => ({ success: true, data }) })
    .mockResolvedValueOnce({ json: async () => ({ success: true, insights: { oneLineVerdict: 'Start with the design review' } }) })
  return render(<ProjectOverview projectId="project1" />)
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
})
