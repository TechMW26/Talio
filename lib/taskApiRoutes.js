import { taskStatusResult } from './taskStatusConfig'

export function getTaskApiBase(task) {
  const projectId = task?.project?._id || task?.project

  if (projectId) {
    return `/api/projects/${projectId}/tasks/${task._id}`
  }

  return `/api/tasks/${task._id}`
}

export function getTaskSubtasksApiBase(task) {
  return `${getTaskApiBase(task)}/subtasks`
}

export async function saveMilestoneMove(task, status, milestoneMove) {
  const token = localStorage.getItem('token')
  const response = await fetch(getTaskApiBase(task), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ status, milestoneMove })
  })
  const result = await response.json()
  if (!response.ok || !result.success || !result.data) throw new Error(result.message || 'Could not move the task. Try again.')
  const { subtasks, progressPercentage, updatedAt, completedAt, lastMilestoneMove } = result.data
  const message = subtasks.some(row => row.pendingAcceptance)
    ? 'Saved. Waiting for teammate confirmation.'
    : taskStatusResult(status, result.data.status).message || 'Task updated'
  return { saved: { status: result.data.status, subtasks, progressPercentage, updatedAt, completedAt, lastMilestoneMove }, message }
}

export function getTaskSubtaskCommentsApiBase(task, subtaskId) {
  return `${getTaskSubtasksApiBase(task)}/${subtaskId}/comments`
}
