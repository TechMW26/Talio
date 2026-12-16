import { useRef, useState } from 'react'
import { HiOutlineCheck, HiOutlineXMark } from 'react-icons/hi2'
import { NativeButton, NativeInput, NativeSelect, NativeTextarea } from '@/components/ui/fernly/native'
import useApiMutation from '@/hooks/useApiMutation'
import { playNotificationSound, NotificationSoundTypes } from '@/lib/notificationSounds'
import toast from '@/utils/toast'
import { requestTitle } from './approvalDisplay'
import styles from './approvals.module.css'

const consequences = {
  task_deletion: 'The task will be removed from the project board.',
  task_completion: 'The task will be marked complete.',
  task_review: 'The task will be marked complete.',
  project_completion: 'The project will be marked complete.',
}

export default function Decision({ row, task, onRefresh }) {
  const [action, setAction] = useState('')
  const [reason, setReason] = useState('')
  const [nextStatus, setNextStatus] = useState('in-progress')
  const [reopen, setReopen] = useState([])
  const [comments, setComments] = useState({})
  const [failure, setFailure] = useState('')
  const pending = useRef(false)
  const { execute, isLoading } = useApiMutation({
    method: 'PUT',
    invalidateKeys: [/^\/api\/projects(?:\/|\?|$)/, /^\/api\/tasks(?:\/|\?|$)/],
    onSuccess: () => {
      playNotificationSound(NotificationSoundTypes.SUCCESS)
      toast.success(action === 'approve' ? 'Request approved' : 'Request rejected')
    },
    onError: message => setFailure(message || 'Could not save the decision. Refresh before trying again.'),
  })
  const reject = action === 'reject'
  const review = ['task_completion', 'task_review'].includes(row.type)
  const canReopen = (task?.subtasks || []).filter(item => item.completed || item.pendingAcceptance)
  const deletion = row.type === 'task_deletion'

  async function submit(event) {
    event.preventDefault()
    if (!action || pending.current || failure || (reject && !reason.trim())) return
    pending.current = true
    const body = { action }
    if (task) body.expectedTaskUpdatedAt = task.updatedAt || 0
    if (reject) body.comment = reason.trim()
    if (reject && review) {
      body.newStatus = nextStatus
      if (reopen.length) {
        body.subtasksToUnmark = reopen
        body.subtaskComments = Object.fromEntries(reopen.map(key => [key, comments[key]?.trim() || '']))
      }
    }
    try {
      if (row.source === 'completion') {
        await execute('/api/projects/' + encodeURIComponent(row.project._id) + '/approval', {
          approvalId: row._id, action, remark: reject ? reason.trim() : '',
        })
      } else {
        await execute('/api/projects/approvals/' + encodeURIComponent(row._id), body)
      }
    } finally {
      pending.current = false
    }
  }

  if (!Object.hasOwn(consequences, row.type)) return <p className={styles.notice}>Review this request from the project.</p>

  return <footer className={styles.decision}>
    {!action ? <div className={styles.actions}>
      <NativeButton className={styles.reject} onClick={() => setAction('reject')}><HiOutlineXMark /> Reject</NativeButton>
      <NativeButton className={deletion ? styles.danger : styles.primary} onClick={() => setAction('approve')}>
        <HiOutlineCheck /> {deletion ? 'Approve deletion' : 'Approve'}
      </NativeButton>
    </div> : <form onSubmit={submit} aria-label="Confirm decision">
      <div className={styles.formFields}>
        <strong>{reject ? 'Reject' : 'Approve'} “{task?.title || requestTitle(row)}”?</strong>
        {!reject && <p>{consequences[row.type]}</p>}
        {reject && <>
          <label>Reason for rejection
            <NativeTextarea value={reason} rows={2} maxLength={2000} required disabled={isLoading}
              placeholder="What needs to change?" onChange={event => setReason(event.target.value)} />
          </label>
          {review && <label>Return task to
            <NativeSelect value={nextStatus} disabled={isLoading} onChange={event => setNextStatus(event.target.value)}>
              <option value="in-progress">In progress</option>
              <option value="todo">To do</option>
              <option value="blocked">Blocked</option>
            </NativeSelect>
          </label>}
          {review && canReopen.length > 0 && <fieldset disabled={isLoading}>
            <legend>Reopen milestones (optional)</legend>
            <NativeButton type="button" onClick={() => setReopen(reopen.length === canReopen.length ? [] : canReopen.map(item => item._id))}>
              {reopen.length === canReopen.length ? 'Clear selection' : 'Select all'}
            </NativeButton>
            {canReopen.map(item => <div key={item._id}>
              <label className={styles.check}>
                <NativeInput type="checkbox" checked={reopen.includes(item._id)} onChange={event =>
                  setReopen(event.target.checked ? [...reopen, item._id] : reopen.filter(key => key !== item._id))} />
                {item.title}
              </label>
              {reopen.includes(item._id) && <NativeInput aria-label={'Feedback for ' + item.title} maxLength={2000}
                placeholder="Milestone feedback (optional)" value={comments[item._id] || ''}
                onChange={event => setComments({ ...comments, [item._id]: event.target.value })} />}
            </div>)}
          </fieldset>}
        </>}
      </div>
      {failure && <p role="alert" className={styles.notice}>{failure}</p>}
      <div className={styles.actions}>
        <NativeButton type="button" disabled={isLoading} onClick={() => { setAction(''); setFailure('') }}>Cancel</NativeButton>
        {failure ? <NativeButton type="button" className={styles.primary} onClick={onRefresh}>Refresh request</NativeButton>
          : <NativeButton type="submit" className={deletion || reject ? styles.danger : styles.primary}
            disabled={isLoading || (reject && !reason.trim())}>
            {isLoading ? 'Saving…' : reject ? 'Confirm rejection' : deletion ? 'Confirm deletion' : 'Confirm approval'}
          </NativeButton>}
      </div>
    </form>}
  </footer>
}
