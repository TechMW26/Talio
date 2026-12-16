import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { HiOutlineArrowLeft, HiOutlineArrowUpRight, HiOutlineCheckCircle, HiOutlineClock } from 'react-icons/hi2'
import { Heading2, NativeButton } from '@/components/ui/fernly/native'
import { Skeleton } from '@/components/ui/AsciiLoading'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { formatDate, person, requestTitle, requestTypes, titleCase } from './approvalDisplay'
import ReviewFiles, { TextWithLinks } from './ReviewFiles'
import Decision from './Decision'
import styles from './approvals.module.css'

function Milestones({ items }) {
  if (!items?.length) return null
  const done = items.filter(item => item.completed && !item.pendingAcceptance).length
  return <section>
    <h3>Milestones <span>{done} of {items.length} complete</span></h3>
    <ul className={styles.milestones}>
      {items.map(item => {
        const state = item.pendingAcceptance ? 'Awaiting sign-off' : item.completed ? 'Complete' : 'Open'
        return <li key={item._id}>
          <div className={styles.milestone} data-complete={state === 'Complete'}>
            {state === 'Complete' ? <HiOutlineCheckCircle /> : <HiOutlineClock />}
            <strong>{item.title}</strong><span>{state}</span>
          </div>
          {item.completedBy && <small>{person(item.completedBy)}{item.completedAt && ' · ' + formatDate(item.completedAt, true)}</small>}
          {item.rejectionComment && <p>Feedback: <TextWithLinks text={item.rejectionComment} /></p>}
          {item.comments?.map(comment => <p key={comment._id}>
            <strong>{person(comment.author)}: </strong><TextWithLinks text={comment.text} />
          </p>)}
        </li>
      })}
    </ul>
  </section>
}

function Evidence({ row, task, history }) {
  const subject = task || row.project
  const assignees = task?.assignees?.filter(a => a.assignmentStatus !== 'rejected' && a.user)
    .map(a => person(a.user) + (a.assignmentStatus === 'pending' ? ' (invited)' : ''))
  const snapshot = row.completionSnapshot || row.metadata?.completionSnapshot
  const generated = row.reason === 'Task "' + row.relatedTask?.title + '" submitted for review' ||
    row.reason === 'Task "' + row.relatedTask?.title + '" is 100% complete and ready for review'
  const requestNote = !generated && row.reason
  return <>
    <dl className={styles.facts}>
      <div><dt>Requested by</dt><dd>{person(row.requestedBy)}</dd></div>
      {task && <div><dt>Assigned to</dt><dd>{assignees?.join(', ') || 'Unassigned'}</dd></div>}
      {row.relatedMember && <div><dt>Member</dt><dd>{person(row.relatedMember)}</dd></div>}
      <div><dt>{task ? 'Due date' : 'Project end'}</dt><dd>{formatDate(task ? task.dueDate : row.project.endDate)}</dd></div>
      {task && <div><dt>Priority</dt><dd data-priority={task.priority}>{titleCase(task.priority) || 'Not set'}</dd></div>}
      <div><dt>Current status</dt><dd>{titleCase(subject.status) || 'Unknown'}</dd></div>
      {task?.estimatedHours > 0 && <div><dt>Estimate</dt><dd>{task.estimatedHours} hours</dd></div>}
    </dl>
    {snapshot && <section><h3>At submission</h3>
      <p>{snapshot.completedTasks} of {snapshot.totalTasks} tasks complete · {snapshot.pendingTasks} remaining</p>
    </section>}
    {row.type === 'project_completion' && row.project.completionPercentage != null &&
      <p>Current project progress: {row.project.completionPercentage}%</p>}
    {requestNote && <section><h3>Request reason</h3><p><TextWithLinks text={requestNote} /></p></section>}
    {(task || row.type === 'project_completion') && <section>
      <h3>{task ? 'Task description' : 'Project description'}</h3>
      <p><TextWithLinks text={subject.description || 'No description provided.'} /></p>
      {task?.lastMilestoneMove?.reason && <p>Milestone skip reason: <TextWithLinks text={task.lastMilestoneMove.reason} /></p>}
    </section>}
    <ReviewFiles row={row} task={task} />
    {task?.comments?.length > 0 && <section><h3>Recent task comments</h3>
      {task.comments.map(comment => <div key={comment._id} className={styles.feedback}>
        <strong>{person(comment.author)}</strong> · {formatDate(comment.createdAt, true)}
        <p><TextWithLinks text={comment.text} /></p>
      </div>)}
    </section>}
    {task?.notes?.length > 0 && <section><h3>Linked team notes</h3>
      {task.notes.map(note => <div key={note._id} className={styles.feedback}>
        <strong>{note.title || 'Team note'}</strong> · {formatDate(note.createdAt)}
        <p><TextWithLinks text={note.content} /></p>
      </div>)}
    </section>}
    <Milestones items={task?.subtasks} />
    {history?.length ? <section><h3>Previous reviews</h3>
      {history.map(review => <div className={styles.feedback} key={review._id}>
        <strong>{requestTypes[review.type]} · {titleCase(review.status)}</strong> · {formatDate(review.date, true)}
        {review.comment && <p><TextWithLinks text={review.comment} /></p>}
      </div>)}
    </section> : row.status === 'pending' && task?.lastRejectionReason ?
      <section><h3>Previous feedback</h3><p><TextWithLinks text={task.lastRejectionReason} /></p></section> : null}
  </>
}

export default function RequestDetails({ row, onBack, onRefresh, opened }) {
  const heading = useRef(null)
  const back = useRef(null)
  const isTask = row.type?.startsWith('task_')
  const hasTask = isTask && row.relatedTask?._id && !row.relatedTask.deleted
  const { data, error, isLoading, mutate } = useAuthedSWR(
    hasTask ? '/api/projects/approvals/' + encodeURIComponent(row._id) : null,
    { keepPreviousData: false, revalidateOnFocus: true, refreshInterval: 0 },
  )
  useEffect(() => {
    if (!opened) return
    if (back.current?.offsetWidth) back.current.scrollIntoView({ block: 'nearest' })
    heading.current?.focus({ preventScroll: true })
  }, [opened])
  const task = hasTask && data?.requestId === row._id && data?.data?._id === row.relatedTask._id ? data.data : null
  const ready = !isTask || (task && !error && data.requestStatus === row.status)
  const href = '/dashboard/projects/' + encodeURIComponent(row.project._id) + (hasTask ? '?task=' + encodeURIComponent(row.relatedTask._id) : '')
  const refresh = () => { onRefresh(); if (hasTask) mutate() }
  return <article className={styles.detail} aria-label="Request details">
    <div className={styles.content}>
      <NativeButton ref={back} className={styles.back} onClick={onBack}><HiOutlineArrowLeft /> All requests</NativeButton>
      <div className={styles.meta}>
        <span className={styles.type} data-kind={row.type}>{requestTypes[row.type] || titleCase(row.type)}</span>
        <span className={styles.state} data-state={row.status}>{titleCase(row.status)}</span>
        <Link href={href}>{hasTask ? 'Open task' : 'Open project'} <HiOutlineArrowUpRight /></Link>
      </div>
      <Heading2 tabIndex={-1} ref={heading}>{task?.title || requestTitle(row)}</Heading2>
      <div className={styles.caption}>
        {row.type !== 'project_completion' && <Link href={href.split('?')[0]}>{row.project.name}</Link>}
        <span>Submitted {formatDate(row.createdAt, true)}</span>
      </div>
      {row.status !== 'pending' && <section className={styles.feedback}>
        <strong>{titleCase(row.status)}{row.reviewedBy && ' by ' + person(row.reviewedBy)}</strong>
        {row.reviewedAt && ' · ' + formatDate(row.reviewedAt, true)}
        {row.reviewerComment && <p><TextWithLinks text={row.reviewerComment} /></p>}
      </section>}
      {hasTask && isLoading ? <div className={styles.placeholders} role="status" aria-label="Loading task details">
        <Skeleton className="h-24 rounded-xl" /><Skeleton className="h-32 rounded-xl" />
      </div> : ready ? <Evidence row={row} task={task} history={data?.history} /> : <>
        <div role="alert" className={styles.notice}>
          {!hasTask ? 'The original task is no longer available.' : error ? 'Couldn’t load the task. Check your connection or access.' : 'This request changed. Refresh to see its current details.'}
          <NativeButton onClick={refresh}>Refresh request</NativeButton>
        </div>
        <p>Requested by {person(row.requestedBy)}</p>
        {row.reason && <p><TextWithLinks text={row.reason} /></p>}
        <ReviewFiles row={row} />
      </>}
    </div>
    {ready && row.status === 'pending' && <Decision key={task?.updatedAt || row._id} row={row} task={task} onRefresh={refresh} />}
  </article>
}
