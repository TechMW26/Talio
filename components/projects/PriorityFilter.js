import { NativeSelect } from '@/components/ui/fernly/native'

export const PRIORITY_OPTIONS = [
  ['critical', 'Critical'],
  ['high', 'High'],
  ['medium', 'Medium'],
  ['low', 'Low'],
]

export default function PriorityFilter({ value, onChange, className }) {
  return (
    <NativeSelect aria-label="Filter by priority" className={className}
      value={value} onChange={event => onChange(event.target.value)}>
      <option value="all">All priorities</option>
      {PRIORITY_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </NativeSelect>
  )
}
