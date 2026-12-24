'use client'

import { useEffect, useRef, useState } from 'react'
import { FaCopy } from 'react-icons/fa'
import { Button } from '@/components/ui/fernly'
import { faceRequest } from '@/lib/client/faceClock'

export default function FaceClockControls({ info, onChange, disabled }) {
  const input = useRef(null)
  const [feedback, setFeedback] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const url = window.location.origin + info.path

  useEffect(() => {
    if (!code) return
    const timer = setTimeout(() => setCode(''), 300000)
    return () => clearTimeout(timer)
  }, [code])

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setFeedback('URL copied.')
    } catch {
      input.current?.focus()
      input.current?.select()
      setFeedback('Copy the selected URL using your device’s Copy command.')
    }
  }

  async function run(action) {
    if (action === 'disable' && !window.confirm('Disable the clock and unpair all devices? Employees can still remove their profiles.')) return
    setBusy(true)
    setError('')
    if (action !== 'listing') setCode('')
    try {
      if (action === 'listing') {
        const { listed } = await faceRequest({ action, listed: !info.listed })
        onChange({ ...info, listed })
        return
      }
      const data = await faceRequest({ action })
      setCode(data.code || '')
      onChange({ ...info, enabled: action === 'issue', listed: action === 'issue' && !!info.listed })
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  return <div className="grid min-w-0 gap-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>Organisation clock URL</strong>
      <span className={info.enabled ? 'text-success-600' : 'text-default-500'}>{info.enabled ? 'Enabled' : 'Disabled'}</span>
    </div>
    <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <input ref={input} aria-label="Organisation clock URL" readOnly value={url} onFocus={e => e.target.select()}
        className="w-full min-w-0 rounded-xl border border-default-200 bg-transparent px-3 py-2" />
      <Button startContent={<FaCopy aria-hidden />} onPress={copy}>Copy URL</Button>
    </div>
    {feedback && <p role="status">{feedback}</p>}
    {info.enabled && <label className="flex items-center gap-2">
      <input type="checkbox" checked={!!info.listed} disabled={busy || disabled} onChange={() => run('listing')} />
      Show organisation name and slug in public tablet search (/clock)
    </label>}
    <p className="text-default-500">Open the link in a signed-out browser on a trusted device. A code works once for five minutes. Pairing lasts 30 days.</p>
    <p>Enabling Face Clock requires face setup for every active linked employee, including admins. Confirm camera access and your organisation’s support process first.</p>
    <div className="flex flex-wrap gap-2">
      <Button color="primary" isDisabled={busy || disabled} onPress={() => run('issue')}>{info.enabled ? 'Create pairing code' : 'Enable and create pairing code'}</Button>
      {info.enabled && <Button color="danger" variant="light" isDisabled={busy || disabled} onPress={() => run('disable')}>Disable and unpair all</Button>}
    </div>
    {code && <div role="status">One-time pairing code: <code className="select-all font-semibold">{code}</code></div>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>
}
