'use client'
import CompactSection from '@/components/mobile/CompactSection'

import PriorityFilter from '@/components/projects/PriorityFilter'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  HiOutlineArrowLeft, HiOutlineArrowPath, HiOutlineChevronRight, HiOutlineInbox,
  HiOutlineMagnifyingGlass, HiOutlinePaperClip,
} from 'react-icons/hi2'
import { Heading1, NativeButton, NativeInput, NativeSelect, Surface } from '@/components/ui/fernly/native'
import { Skeleton } from '@/components/ui/AsciiLoading'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { playNotificationSound, NotificationSoundTypes } from '@/lib/notificationSounds'
import RequestDetails from './RequestDetails'
import { formatDate, person, requestTitle, requestTypes, titleCase } from './approvalDisplay'
import styles from './approvals.module.css'

const keyOf = row => [row.source, row._id].join(':')
const statuses = ['pending', 'approved', 'rejected']

function QueueItem({ row, selected, onChoose }) {
  const who = person(row.requestedBy)
  const count = row.relatedTask?.attachmentCount || 0
  return (
    <li>
      <NativeButton type="button" className={styles.row} aria-current={selected ? 'true' : undefined} onClick={onChoose}>
        <span className={styles.rowMeta}>
          <span className={styles.type} data-kind={row.type}>{requestTypes[row.type] || titleCase(row.type)}</span>
          <time title={formatDate(row.createdAt, true)}>{formatDate(row.createdAt)}</time>
        </span>
        <strong>{requestTitle(row)}</strong>
        {row.type !== 'project_completion' && <span className={styles.projectName}>{row.project?.name}</span>}
        <span className={styles.rowBy}>
          <ProfileAvatar person={row.requestedBy} name={who} size={30} />
          <span>{who}</span>
          {count > 0 && <span className={styles.fileCount} aria-label={count + ' attachments'}><HiOutlinePaperClip />{count}</span>}
          <HiOutlineChevronRight aria-hidden="true" />
        </span>
      </NativeButton>
    </li>
  )
}

export default function ApprovalsPage() {
  const [status, setStatus] = useState('pending')
  const [priority, setPriority] = useState('all')
  const [type, setType] = useState('all')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState(null)
  const previousPending = useRef(null)
  const selectedButton = useRef(null)
  const { data, error, mutate, isValidating, isLoading } = useAuthedSWR('/api/projects/approvals?status=' + status, {
    keepPreviousData: false, revalidateOnFocus: true, refreshInterval: 0,
  })
  const stats = data?.stats
  const needle = query.trim().toLowerCase()
  const rows = (data?.data || []).filter(row =>
    (priority === 'all' || row.relatedTask?.priority === priority) &&
    (type === 'all' || row.type === type) && (!needle || [
      requestTitle(row), row.project?.name, person(row.requestedBy), row.reason, requestTypes[row.type],
    ].some(value => value?.toLowerCase().includes(needle))))
  const current = rows.find(row => keyOf(row) === selection) || rows[0]
  const showDetail = current && keyOf(current) === selection

  useEffect(() => {
    if (stats?.pending == null) return
    if (previousPending.current != null && stats.pending > previousPending.current) playNotificationSound(NotificationSoundTypes.ALERT)
    previousPending.current = stats.pending
  }, [stats?.pending])

  function resetFilters() {
    setQuery('')
    setType('all')
    setPriority('all')
    setSelection(null)
  }
  function backToList() {
    setSelection(null)
    requestAnimationFrame(() => selectedButton.current?.focus())
  }

  return (
    <div className={'page-container ' + styles.page}>
      <header className={styles.header}>
        <div className={styles.title}>
          <Link href="/dashboard/projects" aria-label="Back to projects"><HiOutlineArrowLeft /></Link>
          <Heading1>Approvals</Heading1>
        </div>
        <div className={styles.tabs} role="group" aria-label="Request status">
          {statuses.map(value => (
            <NativeButton key={value} aria-pressed={status === value} onClick={() => {
              if (value !== status) { setStatus(value); resetFilters() }
            }}>
              {titleCase(value)} <span>{stats?.[value] ?? '…'}</span>
            </NativeButton>
          ))}
        </div>
      </header>
      <Surface className={styles.inbox} data-open={Boolean(showDetail)}>
        <aside className={styles.queue} aria-label="Approval requests">
          <div data-dashboard-filters className={styles.filters}>
            <label className={styles.search}>
              <HiOutlineMagnifyingGlass aria-hidden="true" />
              <NativeInput type="search" aria-label="Search requests" placeholder="Search tasks, projects or people"
                value={query} onChange={event => { setQuery(event.target.value); setSelection(null) }} />
            </label>
            <CompactSection tablet title={type !== 'all' || priority !== 'all' ? 'Request filters · Filtered' : 'Request filters'}>
              <div className={styles.filterBar}>
                <NativeSelect aria-label="Request type" value={type} onChange={event => { setType(event.target.value); setSelection(null) }}>
                  <option value="all">All types</option>
                  {Object.entries(requestTypes).map(([value, name]) =>
                    <option key={value} value={value}>{name} ({data?.typeStats?.[value] ?? 0})</option>)}
                </NativeSelect>
                <PriorityFilter value={priority} onChange={value => { setPriority(value); setSelection(null) }} />
              </div>
            </CompactSection>
            <div className={styles.queueCount}>
              <span aria-live="polite">{data && rows.length + (rows.length === 1 ? ' request' : ' requests')}</span>
              <NativeButton aria-label="Refresh requests" title="Refresh requests" disabled={isValidating} onClick={() => mutate()}><HiOutlineArrowPath /></NativeButton>
            </div>
          </div>
          {error ? <div className={styles.empty} role="alert">
            Couldn’t load requests.<NativeButton onClick={() => mutate()}>Retry</NativeButton>
          </div> : isLoading ? <div className={styles.placeholders} role="status" aria-label="Loading requests">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}
          </div> : rows.length ? (
            <ul className={styles.list}>
              {rows.map(row => <QueueItem key={keyOf(row)} row={row} selected={row === current}
                onChoose={event => { selectedButton.current = event.currentTarget; setSelection(keyOf(row)) }} />)}
            </ul>
          ) : (
            <div className={styles.empty}>
              <HiOutlineInbox aria-hidden="true" />
              {needle || type !== 'all' || priority !== 'all' ? <>No matches<NativeButton onClick={resetFilters}>Clear filters</NativeButton></>
                : <span>No {status} requests</span>}
            </div>
          )}
        </aside>
        {current && !error ? <RequestDetails key={keyOf(current)} row={current} onBack={backToList}
          onRefresh={mutate} opened={showDetail} /> : (
          <div className={styles.blank}><HiOutlineInbox aria-hidden="true" />
            {isLoading ? 'Loading requests…' : 'Request details will appear here.'}
          </div>
        )}
      </Surface>
    </div>
  )
}
