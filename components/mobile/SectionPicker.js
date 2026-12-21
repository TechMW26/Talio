'use client'

import { NativeSelect } from '@/components/ui/fernly/native'
import useDashboardViewport from '@/hooks/useDashboardViewport'

// Only for controlled navigation with separate panels. Keep the original tabs
// for desktop keyboards and one source of truth for selection and counts.
export default function SectionPicker({ label, options, value, onChange, children, id }) {
  const viewport = useDashboardViewport()
  if (viewport !== 'phone' && viewport !== 'tablet') return children
  return (
    <NativeSelect className="compact-section-picker" id={id} aria-label={label}
      value={value} onChange={event => onChange(event.target.value)}>
      {options.map(option => (
        <option key={option.id} value={option.id}>
          {option.label}{option.count != null ? ` (${option.count})` : ''}
        </option>
      ))}
    </NativeSelect>
  )
}
