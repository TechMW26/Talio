// Shared by the API fallback and the client when a gateway returns no JSON.
// Only report measured project data. Never invent an AI health score.
export function projectInsightSummary({ taskAnalytics, completionPrediction }) {
  const { total, statusDistribution, overdueCount, dueSoonCount } = taskAnalytics
  const completed = statusDistribution.completed || 0
  const blocked = statusDistribution.blocked || 0
  const recommendations = []
  if (!total) {
    return { summary: 'No tasks yet.', recommendations: ['Add tasks with owners and due dates to start tracking progress.'] }
  }
  if (completed === total) {
    return { summary: 'All tasks are complete.', recommendations: ['Check whether the project still needs final approval.'] }
  }
  const tasks = count => count === 1 ? 'task' : 'tasks'
  if (overdueCount) recommendations.push(`Review ${overdueCount} overdue ${tasks(overdueCount)} and agree on new dates with the owners.`)
  if (blocked) recommendations.push(`Identify what’s holding up ${blocked} blocked ${tasks(blocked)}.`)
  if (dueSoonCount) recommendations.push(`Check ${dueSoonCount} ${tasks(dueSoonCount)} due within three days.`)
  if (!recommendations.length) recommendations.push('Confirm the next deadline with the owners of the remaining tasks.')
  const late = completionPrediction?.projectedDate && completionPrediction.daysVariance < 0
    ? Math.abs(completionPrediction.daysVariance) : 0
  const forecast = late ? ` Forecast: ${late} ${late === 1 ? 'day' : 'days'} late.` : ''
  return { summary: `${completed} of ${total} ${tasks(total)} complete.${forecast}`, recommendations }
}
