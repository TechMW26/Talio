'use client'

import ProfileAvatar from '@/components/profile/ProfileAvatar'

export default function MemberAvatar({
  member,
  className = 'h-9 w-9',
  textClassName = 'text-xs',
  background = 'linear-gradient(135deg, #3B82F6, #2563EB)',
}) {
  const name = [member?.firstName, member?.lastName].filter(Boolean).join(' ') || member?.name || 'Member'
  return <ProfileAvatar person={member} alt={`${name} profile`} className={`${className} ${textClassName}`} style={{ background }} />
}
