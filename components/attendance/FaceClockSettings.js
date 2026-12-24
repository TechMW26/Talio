'use client'

import { useState } from 'react'
import { FaCamera } from 'react-icons/fa'
import { Button, Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/fernly'
import { faceRequest } from '@/lib/client/faceClock'
import FaceScanner from './FaceScanner'
import FaceClockControls from './FaceClockControls'
import styles from './faceClock.module.css'

export default function FaceClockSettings() {
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [consent, setConsent] = useState(false)
  const [improve, setImprove] = useState(false)

  async function run(action) {
    setBusy(true)
    setError('')
    setConsent(false)
    setImprove(false)
    try {
      const data = await faceRequest({ action })
      setInfo(action === 'status' ? data : await faceRequest({ action: 'status' }))
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  return <>
    <Button startContent={<FaCamera />} onPress={() => { setOpen(true); setInfo(null); run('status') }}>Face clock</Button>
    <Modal size="lg" isOpen={open} onClose={() => { setOpen(false); setInfo(null); setConsent(false) }} scrollBehavior="inside">
      <ModalContent>
        <ModalHeader>Face clock</ModalHeader>
        <ModalBody>
          <div className={styles.manage}>
            {error && <p role="alert">{error}</p>}
            {!info && busy && <p>Loading settings…</p>}
            {info?.admin && <>
              <FaceClockControls info={info} onChange={setInfo} disabled={busy || consent} />
              <hr />
            </>}
            {info && !info.enabled && !info.admin && <p>Face clock is off for your organisation.</p>}
            {info?.enrolled ? <>
              <strong>Your face is enrolled</strong>
              <p>Additional sampling is {info.improve ? 'on' : 'off'}. Remove your profile to withdraw consent and delete all stored face templates. Attendance records are not deleted.</p>
              <Button isDisabled={busy} onPress={() => { if (window.confirm('Delete your face templates?')) run('remove') }}>Remove my face profile</Button>
            </> : info?.enabled && (info.linked ? <>
              <strong>Enroll your own face</strong>
              <p>Optional. Three camera frames are processed by Talio to match your face at your organisation’s clock. Only encrypted face templates are stored until you remove them here. You can keep using regular attendance.</p>
              <label><input type="checkbox" checked={improve} disabled={busy || consent} onChange={e => setImprove(e.target.checked)} />Improve matching with up to three extra templates from successful, high-confidence scans.</label>
              <label><input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} />I agree to face matching and storage for attendance.</label>
              {consent && <FaceScanner improve={improve} onBusy={setBusy} onResult={() => run('status')} />}
            </> : <p>An employee profile is needed to enroll.</p>)}
          </div>
        </ModalBody>
        <ModalFooter><Button onPress={() => setOpen(false)}>Close</Button></ModalFooter>
      </ModalContent>
    </Modal>
  </>
}
