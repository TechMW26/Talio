// Keep account and employee projections compatible without exposing the rest of
// a populated record (or looking someone up by name).
function photoUrl(record) {
  for (const value of [record?.profilePicture, record?.avatar]) {
    const url = typeof value === 'string' ? value.trim() : ''
    if (/^(?:\/(?!\/)|https?:\/\/|data:image\/(?:jpeg|png|gif|webp);base64,|blob:)/i.test(url) &&
        !/^\/default-avatar\.(png|svg)(?:\?|$)/i.test(url)) return url
  }
  const id = record?.profilePictureFileId || record?.avatarFileId
  return typeof id === 'string' && /^[a-f\d]{24}$/i.test(id) ? '/api/images/' + id.toLowerCase() : null
}

export function profilePhotoFields(person, account) {
  const employee = person?.employeeId && typeof person.employeeId === 'object' ? person.employeeId : person?.employee
  // A populated employee may have a newer picture than its account mirror.
  for (const record of [employee, person, account]) {
    const profilePicture = photoUrl(record)
    if (!profilePicture) continue
    const viewport = record.profilePictureViewport ||
      (record === employee && profilePicture === photoUrl(person) ? person.profilePictureViewport : null)
    return { profilePicture, ...(viewport && { profilePictureViewport: viewport }) }
  }
  return {}
}

// Use the existing cached private-media variant. Never rewrite an external or
// signed URL, or pass credentials to a different origin.
export function avatarThumbnail(url) {
  if (!/^\/api\/images\/[a-f\d]{24}(?:\?v=[\w.-]+)?$/i.test(url)) return url
  return url + (url.includes('?') ? '&' : '?') + 'w=256&h=256'
}
