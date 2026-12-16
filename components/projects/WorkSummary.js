export default function WorkSummary({ counts }) {
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-2 mb-5 text-sm tabular-nums">
      {Object.entries(counts).map(([label, value]) => (
        <div key={label} className="flex items-center gap-1.5">
          <dt className="text-default-500">{label}</dt>
          <dd className={value && label === 'Overdue' ? 'font-semibold text-danger' : 'font-semibold text-default-800'}>{value ?? 0}</dd>
        </div>
      ))}
    </dl>
  )
}
