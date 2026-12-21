'use client'

import { NativeSelect } from '@/components/ui/fernly/native'
import useDashboardViewport from '@/hooks/useDashboardViewport'

// Jump within the existing form. Do not hide required fields or create
// per-step draft state; the original submit and validation remain in charge.
export default function FormSections({ labels }) {
  const viewport = useDashboardViewport()
  if (viewport !== 'phone' && viewport !== 'tablet') return null
  function jump(event, index) {
    const root = event.currentTarget.closest('[data-compact-page]')
    const section = root?.querySelector(`[data-form-section="${index}"]`)
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: 'start' })
  }
  return (
    <nav aria-label="Form sections" className="compact-form-sections">
      {labels.length > 2 ? (
        <NativeSelect aria-label="Jump to section" value="" onChange={event => jump(event, Number(event.target.value))}>
          <option value="" disabled>Jump to section…</option>
          {labels.map((label, index) => <option key={label} value={index}>{label}</option>)}
        </NativeSelect>
      ) : labels.map((label, index) => (
        <button type="button" key={label} onClick={event => jump(event, index)}>{label}</button>
      ))}
    </nav>
  )
}
