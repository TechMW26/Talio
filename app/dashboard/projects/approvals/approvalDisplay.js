export const requestTypes = {
  task_review: 'Task review',
  task_completion: 'Task completion',
  task_deletion: 'Task deletion',
  project_completion: 'Project completion',
  member_removal: 'Member removal',
}

export const titleCase = value => String(value || '').replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase())
export const person = value => [value?.firstName, value?.lastName].filter(Boolean).join(' ') || value?.employeeCode || 'Unknown user'

export function requestTitle(row) {
  if (row.type === 'project_completion') return row.project?.name || 'Project completion'
  if (row.type === 'member_removal') return 'Remove ' + person(row.relatedMember)
  return row.relatedTask?.title || row.metadata?.taskTitle || row.reason || requestTypes[row.type] || 'Request'
}

export function formatDate(value, time = false) {
  const date = new Date(value)
  if (!value || !Number.isFinite(+date)) return 'Not set'
  return date.toLocaleString('en-GB', {
    day: 'numeric', month: 'short',
    ...(time || date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
    ...(time ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}),
  })
}

// Uploads use authenticated root-relative URLs. Never pass user-supplied schemes
// or protocol-relative links to the app's downloader.
export function safeLink(value) {
  if (typeof value !== 'string' || !value || /[\u0000-\u001f\\]/.test(value)) return null
  if (/^\/(?!\/)/.test(value)) return value
  if (!/^https?:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    return url.username || url.password ? null : url.href
  } catch { return null }
}

export function relatedFiles(row, task) {
  const files = new Map()
  const collect = (items, source) => {
    if (!Array.isArray(items)) return
    for (const item of items) {
      const raw = typeof item === 'string' ? item : item?.url || item?.fileUrl
      const url = safeLink(raw)
      const name = item?.name || item?.fileName || (url && url.split('?')[0].split('/').pop()) || 'Attachment'
      const key = url || 'missing:' + name
      if (!files.has(key)) files.set(key, { name, url, size: item?.size || item?.fileSize, source })
    }
  }
  collect(row.attachments, 'Request')
  collect(row.metadata?.attachments, 'Request')
  collect(task?.attachments, 'Task')
  if (row.type === 'project_completion') collect(row.project?.attachments, 'Project')
  for (const milestone of task?.subtasks || []) collect(milestone.attachments, milestone.title)
  return [...files.values()]
}
