'use client'

import { useEffect, useState } from 'react'
import { apiMutate } from '@/hooks/useApiMutation'
import toast from '@/utils/toast'

const endpoint = '/api/employees/desktop-clock'
const names = { required: 'Required', 'not-required': 'Not required', exception: 'Exception', unreviewed: 'Unreviewed' }

export function useDesktopRules(ids) {
  const key = ids.join(',')
  const [snapshot, setSnapshot] = useState(null)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(n => n + 1)
  useEffect(() => {
    if (!key) return
    let active = true
    apiMutate(endpoint, { body: { action: 'statuses', ids: key.split(',') } })
      .then(({ rules }) => {
        if (active) setSnapshot({ key, version, values: Object.fromEntries(rules.map(rule => [rule.employeeId, rule])) })
      })
      .catch(() => { if (active) setSnapshot({ key, version, values: {} }) })
    return () => { active = false }
  }, [key, version])

  const current = snapshot?.key === key && snapshot.version === version
  const update = (id, rule) => setSnapshot(prev => prev?.key === key && prev.version === version
    ? { ...prev, values: { ...prev.values, [id]: rule } } : prev)
  return { loading: !current, values: current ? snapshot.values : {}, refresh, update }
}

export function DesktopRuleControl({ employeeId, name, rules, dropdown = false }) {
  const [saving, setSaving] = useState(false)
  const rule = rules.values[employeeId]
  if (rules.loading) return <span className="text-xs text-default-500">Loading…</span>
  if (!rule) return <button type="button" className="text-sm underline" onClick={rules.refresh}>Retry desktop rule</button>

  async function save(decision) {
    if (saving || decision === rule.decision) return
    setSaving(true)
    try {
      const { review } = await apiMutate(endpoint, {
        body: { action: 'save', employeeId, decision, scope: rule.scope, revision: rule.revision },
      })
      rules.update(employeeId, review)
      toast.success('Desktop rule saved: ' + names[review.decision])
    } catch (error) {
      toast.error(error.message)
      rules.refresh()
    } finally { setSaving(false) }
  }

  const required = rule.decision === 'required'
  if (dropdown) return <>
    <select aria-label="Desktop required" className="w-full" disabled={saving} value={rule.decision}
      onChange={e => save(e.target.value)}>
      {Object.entries(names).map(([value, label]) =>
        <option key={value} value={value} disabled={value === 'required' && !rule.title}>{label}</option>)}
    </select>
    <p className="mt-1 text-xs text-default-500" role="status">
      {saving ? 'Saving…' : rule.title
        ? 'Saves immediately for ' + rule.title + '. Review again after changing the assignment.'
        : 'Save a designation before requiring a desktop.'}
    </p>
  </>

  return <div className="flex flex-col items-center gap-1">
    <button type="button" role="switch" aria-checked={required} aria-label={'Desktop required for ' + name}
      disabled={saving || (!required && !rule.title)}
      onClick={() => save(required ? 'not-required' : 'required')}
      className="inline-flex min-h-9 items-center px-1 disabled:opacity-50">
      <span className={'flex h-6 w-11 items-center rounded-full p-1 ' + (required ? 'bg-primary' : 'bg-default-400')}>
        <span className={'h-4 w-4 rounded-full bg-white shadow transition-transform ' + (required ? 'translate-x-5' : '')} />
      </span>
    </button>
    <span className="text-xs text-default-500">{saving ? 'Saving…' : !rule.title ? 'No title' : names[rule.decision]}</span>
  </div>
}

export function DesktopRuleField({ employeeId }) {
  const rules = useDesktopRules([employeeId])
  return <div>
    <div className="mb-2 text-sm font-medium text-default-700">Desktop required</div>
    <DesktopRuleControl employeeId={employeeId} dropdown rules={rules} />
  </div>
}
