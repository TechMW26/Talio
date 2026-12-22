'use client'

import { useState } from 'react'
import { Skeleton } from './AsciiLoading'

export default function MiraAttention({ attention, onOpen, closeButton, children }) {
  const [pending, setPending] = useState(''), [error, setError] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [showReply, setShowReply] = useState(false)
  const events = attention?.events || []
  if (attention?.error && !events.length) return <div role="alert" className="mx-3 my-2 rounded-xl bg-default-100 p-3 text-xs text-default-500">Mira attention is temporarily unavailable. <button type="button" onClick={attention.refresh} className="ml-2 text-primary-600">Retry</button></div>
  if (attention?.isLoading && !events.length) return <div role="status" aria-label="Checking your attention items" className="mx-3 my-2"><Skeleton className="h-12 w-full rounded-xl" /></div>
  if (!events.length) return null
  const index = Math.max(0, events.findIndex(event => event.id === selectedId))
  const item = events[index]
  const viewingReply = Boolean(children && showReply)
  async function update(action) {
    setPending(item.id); setError(null)
    try { await attention.update(item.id, action, action === 'snooze' ? 30 : undefined) }
    catch (error) { setError({ id: item.id, message: error.message || 'Could not update this item.' }) }
    finally { setPending('') }
  }
  return <section aria-label="Mira attention" className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="flex shrink-0 items-center gap-1 px-3 pt-2 text-xs text-slate-300">
      {children ? (
        <button type="button" className="rounded-full px-1 py-2 font-medium text-sky-200 hover:bg-white/10" onClick={() => setShowReply(!viewingReply)}>
          {viewingReply ? 'Notifications' : 'Mira reply'}
        </button>
      ) : <span className="pl-1 font-medium">{attention.feed?.quietHours ? 'Quiet hours' : 'Mira'}</span>}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {!viewingReply && events.length > 1 && <>
          <button type="button" aria-label="Previous notification" className="h-8 w-8 rounded-full text-lg hover:bg-white/10" onClick={() => setSelectedId(events[(index + events.length - 1) % events.length].id)}>‹</button>
          <span className="tabular-nums" aria-live="polite">{index + 1} / {events.length}</span>
          <button type="button" aria-label="Next notification" className="h-8 w-8 rounded-full text-lg hover:bg-white/10" onClick={() => setSelectedId(events[(index + 1) % events.length].id)}>›</button>
        </>}
        {closeButton}
      </div>
    </div>
    {viewingReply ? <div className="mira-floating-details-body flex-1">{children}</div> : <>
      {/* Fade only the bottom padding, so the last line is clear at the end of the scroll. */}
      <article key={item.id} tabIndex={0} aria-label={item.title}
        className="mira-floating-details-body scrollbar-show flex-1 [mask-image:linear-gradient(black_calc(100%-14px),transparent)] focus-visible:outline-offset-[-2px]">
        <h3 className="text-sm font-semibold text-white">{item.title}</h3>
        <p className="mt-1 whitespace-pre-wrap text-[13px] leading-[1.45] text-slate-200">{item.summary}</p>
        {item.context?.actionItems?.length > 0 && <p className="mt-2 text-xs leading-relaxed text-slate-300">Your recorded actions: {item.context.actionItems.join('; ')}</p>}
      </article>
      {error?.id === item.id && <p role="alert" className="px-4 py-1 text-xs text-red-300">{error.message}</p>}
      <div className="grid shrink-0 grid-cols-[1fr_1.5fr_1fr] items-center gap-1 border-t border-white/10 px-3 py-2 text-center text-xs font-medium text-slate-200">
        <a href={item.link} onClick={onOpen ? event => { event.preventDefault(); onOpen(item) } : undefined} className="rounded-full bg-sky-400/15 py-2 hover:bg-sky-400/25">Open</a>
        <button type="button" disabled={Boolean(pending)} onClick={() => update('snooze')} className="rounded-full py-2 hover:bg-white/10 disabled:opacity-50">Snooze 30m</button>
        <button type="button" disabled={Boolean(pending)} onClick={() => update('dismiss')} aria-label={`Dismiss ${item.title}`} className="rounded-full py-2 hover:bg-white/10 disabled:opacity-50">Dismiss</button>
      </div>
    </>}
  </section>
}
