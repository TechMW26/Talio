'use client'

import { useState } from 'react'
import { avatarThumbnail, profilePhotoFields } from '@/lib/profilePhoto'
import { photoViewportStyle } from '@/lib/profilePhotoViewport'
import styles from './ProfileAvatar.module.css'

// Remount only the picture when the employee changes photos. A failed thumbnail
// can fall back to the original once, without leaving a broken image in the row.
function Picture({ url, viewport, alt, fallback }) {
  const [src, setSrc] = useState(() => avatarThumbnail(url))
  if (!src) return fallback
  return <img src={src} alt={alt} loading="lazy" decoding="async" draggable={false}
    style={viewport ? photoViewportStyle(viewport) : undefined}
    onError={() => setSrc(src === url ? null : url)} />
}

export default function ProfileAvatar({ person, name, className = '', size, alt = '', style }) {
  const { profilePicture, profilePictureViewport } = profilePhotoFields(person)
  const employee = person?.employeeId && typeof person.employeeId === 'object' ? person.employeeId : person?.employee
  const label = name || [person?.firstName, person?.lastName].filter(Boolean).join(' ') ||
    [employee?.firstName, employee?.lastName].filter(Boolean).join(' ') ||
    person?.fullName || person?.name || person?.email?.[0] || ''
  const words = String(label).trim().split(/\s+/)
  const initials = ((words[0]?.[0] || '') + (words.length > 1 ? words.at(-1)[0] : '')).toUpperCase() || '?'
  const fallback = <span className={styles.initials}>{initials}</span>
  return (
    <span className={`${styles.avatar} ${className}`} aria-hidden={alt ? undefined : true}
      style={size ? { fontSize: Math.max(11, Math.round(size * .35)), ...style, width: size, height: size } : style}>
      {profilePicture
        ? <Picture key={profilePicture} url={profilePicture} viewport={profilePictureViewport} alt={alt} fallback={fallback} />
        : fallback}
    </span>
  )
}
