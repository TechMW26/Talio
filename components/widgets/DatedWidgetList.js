'use client'

import Link from 'next/link'
import styles from './WidgetDesign.module.css'

export default function DatedWidgetList({ title, href, feed, items, empty }) {
  const { isLoading, error, data, mutate } = feed
  return <div className={`${styles.surface} flex flex-col`}>
    <header className="flex items-center justify-between gap-2 mb-3">
      <h3 className={styles.title}>{title}</h3>
      <Link className="text-sm underline" href={href}>View all</Link>
    </header>
    {isLoading ? <p role="status">Loading…</p> : error || !Array.isArray(data?.data) ?
      <p role="alert">Unable to load this list. <button type="button" className="underline" onClick={() => mutate()}>Retry</button></p>
      : items.length === 0 ? <p className="text-sm text-default-500">{empty}</p>
      : <ul data-widget-list="" aria-label={title} className="overflow-y-auto min-h-0">
        {items.map(item => <li key={item.id} data-widget-card="" className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <span className="break-words min-w-0">{item.title}</span>
          <time className="text-default-500 text-xs" dateTime={item.date}>{item.label}</time>
        </li>)}
      </ul>}
  </div>
}
