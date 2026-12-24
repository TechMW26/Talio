'use client'

import { useEffect, useState } from 'react'
import { FaSyncAlt } from 'react-icons/fa'
import { Button, Card, CardBody } from '@/components/ui/fernly'
import FaceClockControls from '@/components/attendance/FaceClockControls'
import { faceRequest } from '@/lib/client/faceClock'

export default function FaceClockTab({ onSelect }) {
  const [info, setInfo] = useState(null)
  const [overview, setOverview] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision(value => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    setOverview(null)
    const failed = e => { if (!signal.aborted) setError(e.message) }
    faceRequest({ action: 'status' }, null, signal).then(result => {
      if (!signal.aborted) setInfo(result)
    }).catch(failed)
    faceRequest({ action: 'overview' }, null, signal).then(result => {
      if (!signal.aborted) setOverview(result)
    }).catch(failed)
    return () => controller.abort()
  }, [revision])

  return <div className="space-y-5 text-sm">
    {info?.admin && <Card shadow="none" className="border border-default-200">
      <CardBody className="p-5"><FaceClockControls info={info} onChange={setInfo} /></CardBody>
    </Card>}
    {error && <div role="alert" className="flex items-center gap-3">{error}<Button onPress={refresh}>Try again</Button></div>}
    {!error && (!overview || !info) && <p role="status">Loading clock settings…</p>}
    {info?.admin && overview && <Card shadow="none" className="border border-default-200">
      <CardBody className="gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>Schedules &amp; work locations</strong>
          <Button size="sm" variant="light" startContent={<FaSyncAlt aria-hidden />} onPress={refresh}>Refresh</Button>
        </div>
        <p className="text-default-500">Each scan uses the employee’s current company settings. Changes apply to the next scan without pairing again. {overview.assignmentRequired && 'Assign each employee to a company before they use the clock.'}</p>
        {!overview.workplaces.length && <p>No active companies. Activate a company in Organisation settings.</p>}
        {overview.workplaces.map((row, index) => <section key={index} className="grid min-w-0 gap-3 break-words border-t border-default-200 pt-4 lg:grid-cols-3">
          <div><strong>{row.name}</strong><p className="mt-1 text-default-500">{row.timezone}</p></div>
          <div className="tabular-nums">
            <strong>{row.start} – {row.end}</strong>
            <p className="mt-1 text-default-500">{row.workingDays.map(day => day[0].toUpperCase() + day.slice(1, 3)).join(', ')}</p>
            <p className="text-default-500">{row.grace} min grace</p>
          </div>
          <div>
            <strong>Geofencing: {row.mode}</strong>
            {row.sites.length ? <ul className="mt-1 space-y-2">{row.sites.map((site, i) => <li key={i}>
              {site.name} · {site.radius} m
              <p className="text-xs text-default-500">{[site.shared ? 'Organisation' : 'Company', site.restricted && 'Restricted', site.strict && row.mode === 'Warn' && 'Strict'].filter(Boolean).join(' · ')}</p>
            </li>)}</ul> : <p className="mt-1 text-default-500">{row.mode === 'Strict' ? 'No active sites. Scans will be blocked.' : 'No active sites'}</p>}
          </div>
        </section>)}
        <div className="flex flex-wrap gap-2 border-t border-default-200 pt-4">
          <Button onPress={() => onSelect('company')}>Edit hours</Button>
          <Button onPress={() => onSelect('geofencing')}>Manage locations</Button>
        </div>
      </CardBody>
    </Card>}
  </div>
}
