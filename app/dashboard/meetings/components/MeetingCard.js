'use client'
import { useCompanyTimezone } from '@/contexts/CompanyTimezoneContext'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { Surface } from '@/components/ui/fernly'


import { Heading3, NativeButton } from '@/components/ui/fernly/native'
import { useState } from 'react'
import Link from 'next/link'
import {
  HiOutlineVideoCamera, HiOutlineMapPin, HiOutlineCheck, HiOutlineXMark,
  HiOutlineQuestionMarkCircle, HiOutlinePlayCircle, HiOutlinePencilSquare
} from 'react-icons/hi2'
import { Modal as Modal } from '@/components/ui/fernly'
import { ModalContent, ModalHeader, ModalBody, ModalFooter, Button, Textarea } from '@/components/ui/fernly'
import MeetingJoinLink from './MeetingJoinLink'

export default function MeetingCard({ meeting, period, onRespond, onEdit }) {
  const companyZone = useCompanyTimezone()
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [responding, setResponding] = useState(false)

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-IN', {
      timeZone: companyZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    })
  }

  const formatTime = (date) => {
    return new Date(date).toLocaleTimeString('en-IN', {
      timeZone: companyZone,
      hour: '2-digit',
      minute: '2-digit'
    })
  }

  const getStatusColor = (status) => {
    switch (status) {
      case 'scheduled':
        return 'bg-blue-400/15 text-blue-300'
      case 'in-progress':
        return 'bg-emerald-400/15 text-emerald-300'
      case 'completed':
        return 'bg-white/10 text-zinc-300'
      case 'cancelled':
        return 'bg-rose-400/15 text-rose-300'
      default:
        return 'bg-white/10 text-zinc-300'
    }
  }

  const getInviteStatusBadge = (status) => {
    switch (status) {
      case 'accepted':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-emerald-400/15 text-emerald-300">
            Accepted
          </span>
        )
      case 'rejected':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-rose-400/15 text-rose-300">
            Declined
          </span>
        )
      case 'maybe':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-amber-400/15 text-amber-300">
            Maybe
          </span>
        )
      case 'pending':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-amber-400/15 text-amber-300">
            Pending
          </span>
        )
      default:
        return null
    }
  }

  const handleRespond = async (response) => {
    setResponding(true)
    try {
      if (response === 'rejected' && !rejectReason) {
        setShowRejectModal(true)
        setResponding(false)
        return
      }
      await onRespond(meeting._id, response, rejectReason)
      setShowRejectModal(false)
      setRejectReason('')
    } finally {
      setResponding(false)
    }
  }

  const handleRejectSubmit = async () => {
    setResponding(true)
    try {
      await onRespond(meeting._id, 'rejected', rejectReason)
      setShowRejectModal(false)
      setRejectReason('')
    } finally {
      setResponding(false)
    }
  }

  const isUpcoming = period === 'upcoming'
  const isNow = period === 'now'
  const actionable = isUpcoming || isNow
  const status = period === 'past' && meeting.status !== 'completed'
    ? 'expired'
    : isNow ? 'in-progress' : meeting.status

  const acceptedCount = meeting.invitees?.filter(i => i.status === 'accepted').length || 0
  const totalInvitees = meeting.invitees?.length || 0

  return (
    <>
      <Surface data-surface="raised" className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-card)] text-[var(--color-text-primary)]">
        {/* Header */}
        <div className="border-b border-[var(--color-border)] px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {meeting.type === 'online' ? (
                <HiOutlineVideoCamera className="w-5 h-5 text-indigo-300" />
              ) : (
                <HiOutlineMapPin className="w-5 h-5 text-amber-300" />
              )}
              <span className="text-sm font-medium text-[var(--color-text-secondary)] capitalize">
                {meeting.type} Meeting
              </span>
            </div>
            <span className={`text-xs px-2 py-1 rounded-full capitalize ${getStatusColor(status)}`}>
              {isNow && meeting.continuing ? 'Continuing' : status}
            </span>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 p-4">
          <Link href={`/dashboard/meetings/${meeting._id}`}>
            <Heading3 className="font-semibold text-[var(--color-text-primary)] mb-2 line-clamp-2">
              {meeting.title}
            </Heading3>
          </Link>

          {meeting.description && (
            <p className="text-sm text-[var(--color-text-secondary)] mb-3 line-clamp-2">
              {meeting.description}
            </p>
          )}

          {/* Date & Time */}
          <div className="flex items-center gap-2 text-sm text-[var(--color-text-secondary)] mb-2 max-[420px]:flex-col max-[420px]:items-start max-[420px]:gap-0.5">
            <span>{formatDate(meeting.scheduledStart)}</span>
            <span aria-hidden="true" className="max-[420px]:hidden">•</span>
            <span>{formatTime(meeting.scheduledStart)} - {formatTime(meeting.scheduledEnd)}</span>
          </div>

          {/* Location (for offline) */}
          {meeting.type === 'offline' && meeting.location && (
            <div className="flex items-center gap-2 text-sm text-[var(--color-text-secondary)] mb-2">
              <HiOutlineMapPin className="w-4 h-4" />
              <span className="line-clamp-1">{meeting.location}</span>
            </div>
          )}

          {/* Organizer */}
          <div className="flex items-center gap-2 mb-3">
            <ProfileAvatar person={meeting.organizer} size={30} />
            <span className="text-sm text-[var(--color-text-secondary)]">
              {meeting.isOrganizer ? 'You' : `${meeting.organizer?.firstName} ${meeting.organizer?.lastName}`}
            </span>
            {meeting.isOrganizer && (
              <span className="text-xs px-1.5 py-0.5 bg-indigo-400/15 text-indigo-300 rounded">
                Organizer
              </span>
            )}
          </div>

          {/* Attendees count */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm text-[var(--color-text-secondary)]">
              <span>{acceptedCount}/{totalInvitees} attending</span>
            </div>

            {/* My invite status */}
            {!meeting.isOrganizer && meeting.myInviteStatus && (actionable || meeting.myInviteStatus !== 'pending') && (
              getInviteStatusBadge(meeting.myInviteStatus)
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="px-4 py-3 border-t border-[var(--color-border)]">
          {/* Response actions for pending invites */}
          {actionable && meeting.myInviteStatus === 'pending' && !meeting.isOrganizer ? (
            <div className="flex items-center gap-2">
              <NativeButton
                onClick={() => handleRespond('accepted')}
                data-response="accept"
                disabled={responding}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
              >
                <HiOutlineCheck className="w-4 h-4" />
                Accept
              </NativeButton>
              <NativeButton
                onClick={() => setShowRejectModal(true)}
                data-response="decline"
                disabled={responding}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
              >
                <HiOutlineXMark className="w-4 h-4" />
                Decline
              </NativeButton>
              <NativeButton
                onClick={() => handleRespond('maybe')}
                aria-label="Maybe"
                disabled={responding}
                className="flex items-center justify-center gap-1.5 px-3 py-2 border border-[var(--color-border)] text-[var(--color-text-primary)] text-sm font-medium rounded-lg hover:bg-gray-100 transition-colors disabled:opacity-50"
              >
                <HiOutlineQuestionMarkCircle className="w-4 h-4" />
              </NativeButton>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {isUpcoming && meeting.isOrganizer && ['scheduled', 'rescheduled'].includes(meeting.status) && onEdit && (
                <NativeButton
                  type="button"
                  onClick={() => onEdit(meeting)}
                  aria-label={`Edit ${meeting.title}`}
                  title="Edit meeting"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-indigo-400/25 bg-indigo-400/10 text-indigo-300 transition-colors hover:bg-indigo-100"
                >
                  <HiOutlinePencilSquare className="h-4 w-4" />
                </NativeButton>
              )}
              {/* Join meeting button for online meetings */}
              {meeting.type === 'online' && (isNow || (isUpcoming && ['scheduled', 'rescheduled'].includes(meeting.status))) && (meeting.isOrganizer || meeting.myInviteStatus === 'accepted') && (
                <MeetingJoinLink
                  roomId={meeting.roomId}
                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700 transition-colors"
                >
                  <HiOutlinePlayCircle className="w-4 h-4" />
                  {isNow ? 'Join Now' : 'Join Meeting'}
                </MeetingJoinLink>
              )}

              {/* View details */}
              <Link
                href={`/dashboard/meetings/${meeting._id}`}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 border border-[var(--color-border)] text-[var(--color-text-primary)] text-sm font-medium rounded-lg hover:bg-gray-100 transition-colors"
              >
                View Details
              </Link>
            </div>
          )}
        </div>
      </Surface>

      {/* Reject Reason Modal */}
      <Modal isOpen={showRejectModal} onOpenChange={setShowRejectModal} size="md">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>Decline Meeting</ModalHeader>
              <ModalBody>
                <p className="text-sm text-default-600 mb-4">
                  Please provide a reason for declining this meeting invitation (optional):
                </p>
                <Textarea
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Reason for declining..."
                  minRows={3}
                />
              </ModalBody>
              <ModalFooter>
                <Button
                  variant="light"
                  onPress={onClose}
                >
                  Cancel
                </Button>
                <Button
                  color="danger"
                  onPress={handleRejectSubmit}
                  data-response="decline"
                  isLoading={responding}
                >
                  {responding ? 'Declining...' : 'Decline'}
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </>
  )
}
