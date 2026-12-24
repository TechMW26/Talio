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
        <ModalHeader>{consent ? 'Register your face' : 'Face clock'}</ModalHeader>
        <ModalBody>
          <div className={styles.manage}>
            {error && <p role="alert">{error}</p>}
            {!info && busy && <p>Loading settings…</p>}
            {info?.admin && !consent && <>
              <FaceClockControls info={info} onChange={setInfo} disabled={busy || consent} />
              <hr />
            </>}
            {info && !info.enabled && !info.admin && <p>Face clock is off for your organisation.</p>}
            {consent ? <>
              <FaceScanner improve={improve} onBusy={setBusy} onResult={() => run('status')} />
              <p>Look straight ahead, then slowly turn left and right when prompted. Hold each angle for a second.</p>
            </> : info?.enrolled ? <>
              <strong>Your face is enrolled</strong>
              <p>Additional sampling is {info.improve ? 'on' : 'off'}. Removing your profile deletes your face templates, not attendance records. If Face Clock is enabled, setup will be required again.</p>
              <Button isDisabled={busy} onPress={() => { if (window.confirm('Delete your face templates? Setup will be required again if Face Clock is enabled.')) run('remove') }}>Remove my face profile</Button>
            </> : info?.enabled && (info.linked ? <>
              <strong>Register your face</strong>
              <p>Talio selects three frames from live video: front, left and right. Only those frames are sent for matching. Photos and video aren’t saved. Encrypted face templates are kept until you remove them here.</p>
              <label><input type="checkbox" checked={improve} disabled={busy} onChange={e => setImprove(e.target.checked)} />Improve matching with up to three extra templates from successful, high-confidence scans.</label>
              <Button isDisabled={busy} onPress={() => setConsent(true)}>Agree to face matching and storage</Button>
            </> : <p>An employee profile is needed to enroll.</p>)}
          </div>
        </ModalBody>
        <ModalFooter>
          {consent && <Button isDisabled={busy} onPress={() => setConsent(false)}>Back</Button>}
          <Button onPress={() => { setConsent(false); setOpen(false) }}>Close</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  </>
}
