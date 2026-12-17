// Patch only records belonging to the changed employee; retain report/task data.
export function patchProfilePhotoResponse(response, employeeId, profilePicture, profilePictureViewport) {
  if (!response?.data || typeof response.data !== 'object' || !employeeId) return response
  const id = value => typeof value === 'object' && value ? value._id || value.id : value
  const photo = { profilePicture, ...(profilePictureViewport !== undefined ? { profilePictureViewport } : {}) }
  // Follow known relationships only, not arbitrary message, document or task content.
  const relationships = ['employee', 'employeeId', 'user', 'requestedBy', 'reviewedBy', 'organizer',
    'assignedTo', 'author', 'createdBy', 'sender', 'projectHead', 'employees', 'teamMembers', 'members',
    'assignees', 'participants', 'invitees', 'projectHeads', 'requests', 'approvals', 'tasks', 'projects', 'meetings']
  const patch = record => {
    if (!record || typeof record !== 'object') return record
    if (Array.isArray(record)) {
      const items = record.map(patch)
      return items.some((item, index) => item !== record[index]) ? items : record
    }
    const matches = String(id(record)) === String(employeeId) || String(id(record.employeeId)) === String(employeeId)
    let result = matches ? { ...record, ...photo } : record
    for (const key of relationships) {
      if (!record[key] || typeof record[key] !== 'object') continue
      const next = patch(record[key])
      if (next !== record[key]) {
        if (result === record) result = { ...record }
        result[key] = next
      }
    }
    return result
  }
  const data = patch(response.data)
  return data === response.data ? response : { ...response, data }
}
