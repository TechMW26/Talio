import ProfileAvatar from './ProfileAvatar'

// The caller chooses the visible fields and permission-gated links.
export default function RecordIdentity({ person, children, detail }) {
  return (
    <div className="flex items-center gap-3">
      <ProfileAvatar person={person} size={40} />
      <div className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
        <div className="text-sm font-medium text-[color:var(--color-text-primary)]">{children}</div>
        {detail && <div className="text-sm text-[color:var(--color-text-secondary)]">{detail}</div>}
      </div>
    </div>
  )
}
