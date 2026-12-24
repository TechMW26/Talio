'use client'

import { useEffect, useState } from 'react'
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/fernly'
import { apiMutate } from '@/hooks/useApiMutation'
import toast from '@/utils/toast'

const choices = {
  required: 'Confirm desk job · require active desktop',
  'not-required': 'Desktop not required',
  exception: 'Allow phone clock-in as an exception',
  unreviewed: 'Clear review · no restriction',
}
const suggestions = {
  desk: 'Likely desk job',
  'non-desk': 'Desktop unlikely to be required',
  uncertain: 'Unclear from the title. Check the actual duties.',
  unavailable: 'AI unavailable. Review manually.',
}
const request = (employeeId, action, data) => apiMutate('/api/employees/desktop-clock', {
  body: { employeeId, action, ...data },
})

export default function DesktopClockReview({ employee, onClose }) {
  const [review, setReview] = useState(null)
  const [decision, setDecision] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [busy, setBusy] = useState('read')
  const [error, setError] = useState('')
  const id = employee._id

  useEffect(() => {
    let active = true
    request(id, 'read').then(({ review }) => {
      if (active) { setReview(review); setDecision(review.decision) }
    }).catch(e => { if (active) setError(e.message) })
      .finally(() => { if (active) setBusy('') })
    return () => { active = false }
  }, [id])

  async function run(action) {
    setBusy(action)
    setError('')
    try {
      const data = await request(id, action, action === 'save'
        ? { decision, scope: review.scope, revision: review.revision } : {})
      if (action === 'save') {
        toast.success('Phone clock-in rule saved.')
        onClose()
      } else {
        if (data.review.scope !== review.scope || data.review.revision !== review.revision) {
          throw new Error('The assignment or review changed. Close and reopen this review.')
        }
        setSuggestion(data.suggestion)
      }
    } catch (e) { setError(e.message) }
    finally { setBusy('') }
  }

  return <Modal isOpen onClose={onClose} size="lg" scrollBehavior="inside" isDismissable={busy !== 'save'}>
    <ModalContent>
      <ModalHeader>Phone clock-in</ModalHeader>
      <ModalBody>
        <div>
          <strong>{employee.firstName} {employee.lastName}</strong>
          <p className="text-sm text-default-500">{review?.title || (busy === 'read' ? 'Loading review…' : 'No job title assigned')}</p>
        </div>
        {review && <>
          {review.changed && <p role="status">Assignment changed. The previous decision no longer applies.</p>}
          <div className="rounded-xl border border-default-200 p-3 space-y-2">
            <Button size="sm" variant="bordered" isDisabled={!!busy || !review.title} onPress={() => run('suggest')}>
              {busy === 'suggest' ? 'Checking title…' : 'Suggest with AI'}
            </Button>
            <p role="status" className="text-sm">{suggestions[suggestion] || 'Only the job title is sent for a suggestion. It never changes attendance rules.'}</p>
          </div>
          <fieldset className="space-y-3" disabled={!!busy}>
            <legend className="font-medium">Administrator decision</legend>
            {Object.entries(choices).map(([value, label]) => <label key={value} className="flex items-center gap-2 text-sm">
              <input type="radio" name="desktop-rule" value={value} disabled={value === 'required' && !review.title}
                checked={decision === value} onChange={() => setDecision(value)} />
              {label}
            </label>)}
          </fieldset>
          <p className="text-sm text-default-500">Only require a desktop when the actual duties need one. This affects future phone clock-ins only.</p>
        </>}
        {error && <p role="alert" className="text-danger">{error}</p>}
      </ModalBody>
      <ModalFooter>
        <Button variant="bordered" isDisabled={busy === 'save'} onPress={onClose}>Cancel</Button>
        <Button color="primary" isDisabled={!!busy || !review || review.decision === decision} onPress={() => run('save')}>
          {busy === 'save' ? 'Saving…' : 'Save decision'}
        </Button>
      </ModalFooter>
    </ModalContent>
  </Modal>
}
