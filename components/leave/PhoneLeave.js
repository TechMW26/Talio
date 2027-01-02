import { HiOutlineCalendar, HiOutlineCheckCircle, HiOutlineClock, HiOutlineEye, HiOutlineHome, HiOutlineXCircle } from 'react-icons/hi2'
import CompactSection from '@/components/mobile/CompactSection'
import styles from './PhoneLeave.module.css'

export function PhoneLeaveBalances({ balances }) {
  return <section className={styles.balances} aria-label="Leave balances">
    <h2>Leave balances</h2>
    <div>
      {balances.map(balance => <div key={balance._id || balance.leaveType?._id}>
        <h3>{balance.leaveType?.name || 'Leave'}</h3>
        <p><strong data-empty={balance.available === 0}>{balance.available ?? '—'}</strong> available</p>
        <p>{balance.used} of {balance.total} used</p>
        {balance.pending > 0 && <p>{balance.pending} pending</p>}
      </div>)}
      {!balances.length && <p>No leave balance allocated</p>}
    </div>
  </section>
}

export function PhoneRequestTotals({ leaves, filter, onFilter }) {
  return <CompactSection title="Request totals" defaultOpen>
    <div className={styles.totals} role="group" aria-label="Leave request status">
      {['all', 'pending', 'approved', 'rejected'].map(status => (
        <button type="button" key={status} aria-pressed={filter === status} onClick={() => onFilter(status)}>
          <strong>{status === 'all' ? leaves.length : leaves.filter(leave => leave.status === status).length}</strong>
          {status === 'all' ? 'All Requests' : status[0].toUpperCase() + status.slice(1)}
        </button>
      ))}
    </div>
  </CompactSection>
}

export function PhoneLeaveCard({ leave, formatDate, onView, onCancel, duration = leave.numberOfDays }) {
  const name = leave.leaveType?.name || leave.leaveTypeName || leave.requestLabel || leave.leaveTypeCode || 'Leave'
  const status = leave.status || 'pending'
  const StatusIcon = status === 'approved' ? HiOutlineCheckCircle : status === 'pending' ? HiOutlineClock : HiOutlineXCircle
  const Icon = /work from home|wfh/i.test(name) ? HiOutlineHome : HiOutlineCalendar
  const date = value => value ? formatDate(value) : 'N/A'
  return <article className={styles.request}>
    <header>
      <Icon aria-hidden="true" />
      <div>Leave type<h3>{name}</h3></div>
      <span data-status={status}><StatusIcon aria-hidden="true" />{status}</span>
    </header>
    <dl>
      <div><dt>Start date</dt><dd>{date(leave.startDate)}</dd></div>
      <div><dt>End date</dt><dd>{date(leave.endDate)}</dd></div>
      <div><dt>Duration</dt><dd>{leave.isHalfDay ? 'Half day' : duration == null ? 'N/A' : `${duration} ${Number(duration) === 1 ? 'day' : 'days'}`}</dd></div>
      {onView
        ? <div><dt>Applied date</dt><dd>{date(leave.appliedDate)}</dd></div>
        : <div><dt>Reason</dt><dd>{leave.reason || '—'}</dd></div>}
    </dl>
    {onView && <button type="button" onClick={onView}><HiOutlineEye aria-hidden="true" />View details</button>}
    {onCancel && <button type="button" className={styles.cancel} onClick={onCancel}>Cancel leave</button>}
  </article>
}
