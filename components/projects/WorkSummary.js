export default function WorkSummary({ counts }) {
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 mb-5 text-sm tabular-nums sm:flex sm:flex-wrap sm:gap-x-5">
      {Object.entries(counts).map(([label, value]) => (
        <div key={label} className="flex min-w-0 items-center justify-between gap-1.5 sm:justify-start">
          <dt className="text-default-500">{label}</dt>
          <dd className={value && label === 'Overdue' ? 'font-semibold text-danger' : 'font-semibold text-default-800'}>{value ?? 0}</dd>
        </div>
      ))}
    </dl>
  )
}
