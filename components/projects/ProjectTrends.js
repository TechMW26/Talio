'use client'

import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, useCompletionPeriod } from '@/components/charts/FernlyCharts'
import styles from './ProjectDelivery.module.css'

export default function ProjectTrends({ data, burndown, averageDays, velocity }) {
  const { days, rows, previous, total, previousTotal, comparison, series, formatDate, periods } = useCompletionPeriod(data, 14)
  const remaining = burndown.slice(-days)
  return <section aria-label="Task completion analytics">
    <div className={styles.range}><h3>Task trends</h3>{periods}</div>
    <div className={styles.plots}>
      <div>
        <h4>Remaining tasks</h4>
        <p>
          {averageDays != null && `Avg. completion: ${averageDays} ${averageDays === 1 ? 'day' : 'days'}`}
          {averageDays != null && velocity != null && ' · '}
          {velocity != null && `Project velocity: ${velocity} per day`}
        </p>
        {remaining.length ? <DeliveryPlot series={remaining} field="remaining" formatDate={formatDate} /> : <p>No task history yet.</p>}
      </div>
      <div>
        <h4>Daily completions</h4>
        {series.length ? <>
          <p>{total} completed · {(total / rows.length).toFixed(1)} per day
            {previous && <span className={styles.previous}>{previousTotal} in prior {days} days</span>}
            {comparison != null && ` (${comparison > 0 ? '+' : ''}${comparison.toFixed(1)}%)`}
          </p>
          <DeliveryPlot series={series} field="completed" previous={previous} formatDate={formatDate} />
        </> : <p>No completion history yet.</p>}
      </div>
    </div>
  </section>
}

function DeliveryPlot({ series, field, previous, formatDate }) {
  const open = field === 'remaining'
  const max = Math.max(1, ...series.map(row => Math.max(row[field], row.previous || 0)))
  return (
    <div className={styles.deliveryPlot}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={series} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
          <CartesianGrid />
          <XAxis dataKey="date" tickFormatter={formatDate} minTickGap={28} />
          <YAxis allowDecimals={false} width={34} tickCount={Math.min(5, max + 1)} />
          <Tooltip labelFormatter={formatDate} />
          {open ? <Area type="stepAfter" dataKey="remaining" name="Remaining" stroke="#21b895" dot={series.length === 1} />
            : <Bar dataKey="completed" name="Completed" fill="#559af5" maxBarSize={22} />}
          {previous && <Line dataKey="previous" name="Previous period" stroke="var(--color-text-secondary)" strokeDasharray="4 4" dot={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
