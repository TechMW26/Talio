'use client'

import { Children, cloneElement, useId, useState } from 'react'
import useDashboardViewport from '@/hooks/useDashboardViewport'

// Only for secondary, self-contained panels. Keep one copy of the content so
// toggling or rotating never resets selections, drafts or form validation.
export default function CompactSection({ title, children, tablet = false, defaultOpen = false }) {
  const viewport = useDashboardViewport()
  const [open, setOpen] = useState(defaultOpen)
  const panels = Children.toArray(children)
  const generatedId = useId()
  const ids = panels.map((panel, index) => panel.props.id || `${generatedId}-${index}`)
  const compact = viewport === 'phone' || (tablet && viewport === 'tablet')
  if (!panels.length) return null

  return (
    <>
      {compact && (
        <button type="button" className="compact-section-toggle" aria-controls={ids.join(' ')}
          aria-expanded={open} onClick={() => setOpen(current => !current)}>
          {title}
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none">
            <path d="m5 8 5 5 5-5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      {compact ? panels.map((panel, index) => cloneElement(panel, {
        id: ids[index],
        'data-compact-collapsed': !open || undefined,
        onInvalidCapture: event => {
          setOpen(true)
          panel.props.onInvalidCapture?.(event)
        },
      })) : panels}
    </>
  )
}
