'use client'
import { useEffect, useState } from 'react'
import { Button, Switch } from '@/components/ui/fernly'
import { productivitySettingsRequest } from '@/lib/client/productivitySettings'

export default function ProductivitySettings() {
  const [settings, setSettings] = useState(null), [enabled, setEnabled] = useState(true)
  const [outside, setOutside] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false)
  const load = async () => {
    setError('')
    try {
      const data = await productivitySettingsRequest()
      setSettings(data); setEnabled(data.screenshotsEnabled); setOutside(data.allowClockedOutScreenshots === true)
    }
    catch (error) { setError(error.message) }
  }
  useEffect(() => { load() }, [])
  const save = async () => {
    setBusy(true); setError(''); setSaved(false)
    try {
      const data = await productivitySettingsRequest(enabled, enabled && outside)
      setSettings(data); setOutside(data.allowClockedOutScreenshots === true); setSaved(true)
    }
    catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  return <section className="rounded-2xl border border-default-200 bg-content1 p-6 space-y-5">
    <p className="text-sm text-default-500">Control screenshot capture for all employees in your organisation. Turning this off stops new screenshot uploads. Existing records are retained and pending analysis can finish. Attendance continues normally.</p>
    {!settings ? (error ? <div role="alert">{error} <Button onPress={load}>Retry</Button></div> : <p role="status">Loading settings…</p>) : <>
      <Switch isSelected={enabled} isDisabled={busy} onValueChange={value => { setEnabled(value); if (!value) setOutside(false); setSaved(false) }}>Screenshot capture {enabled ? 'on' : 'off'}</Switch>
      <p className="text-sm text-default-500">When enabled, eligible employees are captured every 4 minutes. Admin and HR screens remain excluded.</p>
      <div className="space-y-2 border-t border-default-200 pt-4">
        <Switch isSelected={outside} isDisabled={busy || !enabled} onValueChange={value => { setOutside(value); setSaved(false) }}>
          Allow screenshots while clocked out
        </Switch>
        <p className="text-sm text-default-500">During office hours, employees on assigned company laptops can share screenshots for up to an hour before clock-in or after clock-out. Each session requires their permission and has a visible Stop button. Attendance stays unchanged.</p>
        {outside && <p className="text-sm text-default-500">Requires an updated desktop app and the laptop’s Talio asset code configured by IT. Employees can also start a session from the Talio tray menu.</p>}
      </div>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {saved && <p role="status" className="text-success">Productivity settings saved.</p>}
      <Button color="primary" onPress={save} isLoading={busy} isDisabled={busy || (enabled === settings.screenshotsEnabled && outside === Boolean(settings.allowClockedOutScreenshots))}>Save changes</Button>
    </>}
  </section>
}
