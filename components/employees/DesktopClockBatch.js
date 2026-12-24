'use client'

import { useEffect, useState } from 'react'
import { FaDesktop } from 'react-icons/fa'
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/fernly'
import { apiMutate } from '@/hooks/useApiMutation'

const request = (action, data) => apiMutate('/api/employees/desktop-clock', { body: { action, ...data } })
const labels = { desk: 'Desk', 'non-desk': 'No desk', uncertain: 'Needs review' }
const suggested = { desk: 'required', 'non-desk': 'not-required' }

export default function DesktopClockBatch({ onSaved }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button variant="bordered" startContent={<FaDesktop />} onPress={() => setOpen(true)}>Review phone clock-ins</Button>
    {open && <ReviewList close={() => { setOpen(false); onSaved?.() }} />}
  </>
}

function ReviewList({ close }) {
  const [rows, setRows] = useState([])
  const [busy, setBusy] = useState('Loading…')
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [saved, setSaved] = useState(0)

  async function load(seed = false) {
    setBusy(seed ? 'Suggesting…' : 'Loading…')
    setError('')
    try {
      let cursor = null, unavailable = false
      const next = new Map()
      do {
        const page = await request(seed ? 'seed' : 'pending', { cursor })
        for (const row of page.rows) next.set(row.employeeId, row)
        unavailable ||= page.unavailable
        cursor = page.nextCursor
        setBusy((seed ? 'Suggesting… ' : 'Loading… ') + next.size + ' pending')
      } while (cursor)
      setRows(previous => {
        const edits = new Map(previous.map(row => [row.employeeId, row]))
        return [...next.values()].map(row => {
          const prior = edits.get(row.employeeId)
          const unchanged = prior?.scope === row.scope && prior.revision === row.revision
          return { ...row, selected: unchanged && prior.selected, decision: (unchanged && prior.decision) || suggested[row.suggestion] || '' }
        })
      })
      if (unavailable) setError('Some suggestions were unavailable. Retry or choose decisions manually.')
    } catch (e) { setError(e.message) }
    finally { setBusy('') }
  }
  useEffect(() => { load() }, [])

  const visible = rows.filter(row => (!filter || filter === (row.suggestion || 'missing')) &&
    [row.name, row.code, row.title].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const selected = rows.filter(row => row.selected && row.decision)
  const selectable = new Set(visible.filter(row => row.decision).map(row => row.employeeId))
  const all = selectable.size > 0 && visible.every(row => !row.decision || row.selected)
  const edit = (id, values) => setRows(rows.map(row => row.employeeId === id ? { ...row, ...values } : row))
  async function approve() {
    setError('')
    setBusy('Saving…')
    let failed = 0
    try {
      for (let i = 0; i < selected.length; i += 20) {
        const items = selected.slice(i, i + 20).map(({ employeeId, decision, scope, revision }) => ({ employeeId, decision, scope, revision }))
        const result = await request('approve', { items })
        failed += result.failed.length
        setRows(current => current.filter(row => !result.saved.includes(row.employeeId)))
        setSaved(n => n + result.saved.length)
      }
      if (failed) setError(failed + ' not saved. Refresh to review changes before retrying.')
    } catch (e) { setError(e.message + ' Refresh before retrying.') }
    finally { setBusy(''); setConfirming(false) }
  }

  return <Modal isOpen onClose={() => !busy && close()} isDismissable={!busy} size="3xl" scrollBehavior="inside">
    <ModalContent>
      <ModalHeader>Phone clock-in reviews</ModalHeader>
      <ModalBody>
        {confirming ? <>
          <p>Approve {selected.length} selected decisions across all filters?</p>
          <p>{selected.filter(row => row.decision === 'required').length} will require an active desktop for future phone clock-ins.
            {' '}{selected.filter(row => row.decision === 'not-required').length} won’t require one.
            {' '}{selected.filter(row => row.decision === 'exception').length} exceptions.</p>
        </> : <>
          <p className="text-sm">Only unreviewed employees are listed. AI sees job titles, not names. Check actual duties before approving.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="bordered" isDisabled={!!busy || !rows.some(row => !row.suggestion)} onPress={() => load(true)}>Suggest missing tags</Button>
            <Button variant="light" isDisabled={!!busy} onPress={() => load()}>Refresh</Button>
            <span className="text-sm">{rows.length} pending · {saved} saved</span>
          </div>
          {error && <p role="alert" className="text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <input aria-label="Search pending employees" placeholder="Name, code or job title" value={query} onChange={e => setQuery(e.target.value)}
              className="min-w-0 basis-full rounded-lg border border-divider bg-transparent p-2 text-sm sm:flex-1" />
            <select aria-label="AI suggestion" value={filter} onChange={e => setFilter(e.target.value)}>
              <option value="">All tags</option><option value="missing">Not tagged</option>
              {Object.entries(labels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} disabled={!!busy || !selectable.size}
            onChange={() => setRows(rows.map(row => selectable.has(row.employeeId) ? { ...row, selected: !all } : row))} />
            Select all filtered decisions ({selectable.size})</label>
          {!busy && !visible.length && !error && <p>{rows.length ? 'No matching employees.' : 'No pending reviews.'}</p>}
          <div className="divide-y divide-divider">
            {visible.map(row => <div key={row.employeeId} className="flex flex-wrap items-center gap-3 py-3">
              <input type="checkbox" aria-label={'Select ' + row.name} disabled={!!busy || !row.decision} checked={row.selected}
                onChange={() => edit(row.employeeId, { selected: !row.selected })} />
              <div className="min-w-0 flex-1 break-words text-sm">
                <strong>{row.name}</strong> {row.code}
                <p>{row.title || 'Missing job title'}</p>
                <p className="text-default-500">AI: {labels[row.suggestion] || 'Not tagged'}</p>
              </div>
              <select className="ml-6 w-full sm:ml-0 sm:w-auto" aria-label={'Decision for ' + row.name} value={row.decision} disabled={!!busy}
                onChange={e => edit(row.employeeId, { decision: e.target.value, selected: !!e.target.value })}>
                <option value="">Choose…</option><option value="required" disabled={!row.title}>Desk required</option>
                <option value="not-required">No desk</option><option value="exception">Exception</option>
              </select>
            </div>)}
          </div>
        </>}
        {busy && <p role="status">{busy}</p>}
      </ModalBody>
      <ModalFooter>
        <Button variant="bordered" isDisabled={!!busy} onPress={() => confirming ? setConfirming(false) : close()}>{confirming ? 'Back' : 'Close'}</Button>
        <Button color="primary" isDisabled={!!busy || !selected.length} onPress={() => confirming ? approve() : setConfirming(true)}>
          {confirming ? 'Confirm approval' : 'Approve selected (' + selected.length + ')'}
        </Button>
      </ModalFooter>
    </ModalContent>
  </Modal>
}
