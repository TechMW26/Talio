'use client'
import CompactSection from '@/components/mobile/CompactSection'
import { Button, Skeleton, Surface, Tab, Tabs } from '@/components/ui/fernly'
import { Heading1, NativeInput, NativeSelect, Heading2, NativeButton } from '@/components/ui/fernly/native'
import { useState, useEffect, useMemo } from 'react'
import {
  HiOutlineCalendarDays, HiOutlinePlus, HiOutlineMagnifyingGlass,
  HiOutlineChevronLeft, HiOutlineChevronRight
} from 'react-icons/hi2'
import { meetingTimeline } from '@/lib/meetings/meetingTimeline'
import toast from '@/utils/toast'
import { useSocket, REALTIME_EVENTS } from '@/contexts/SocketContext'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import { DataErrorState } from '@/components/ui/ErrorBoundary'
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator'
import CreateMeetingModal from './components/CreateMeetingModal'
import MeetingCard from './components/MeetingCard'
import EditMeetingModal from './components/EditMeetingModal'

const periods = {
  upcoming: { label: 'Upcoming', empty: 'No upcoming meetings' },
  now: { label: 'Now', empty: 'No meetings in progress' },
  past: { label: 'Past', empty: 'No completed or expired meetings' },
  cancelled: { label: 'Cancelled', empty: 'No cancelled meetings' }
}

export default function MeetingsPage() {
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [editingMeeting, setEditingMeeting] = useState(null)
  const [filter, setFilter] = useState({ type: 'all', view: 'all', period: 'upcoming', search: '' })
  const [searchQuery, setSearchQuery] = useState('')
  const [page, setPage] = useState(1)
  const hasFilters = filter.type !== 'all' || filter.view !== 'all'

  function changeFilter(changes) {
    setFilter(previous => ({ ...previous, ...changes }))
    setPage(1)
  }

  useEffect(() => {
    const search = searchQuery.trim()
    if (search === filter.search) return
    const timer = setTimeout(() => changeFilter({ search }), 300)
    return () => clearTimeout(timer)
  }, [searchQuery, filter.search])

  // Real-time updates
  const { socket, isConnected, onMeetingUpdate, subscribe } = useSocket()

  // SWR-based data fetching
  const meetingsParams = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), limit: '20', period: filter.period })
    if (filter.type !== 'all') params.append('type', filter.type)
    if (filter.view !== 'all') params.append('view', filter.view)
    if (filter.search) params.append('search', filter.search)
    return params.toString()
  }, [filter, page])

  const { data: meetingsRes, error, isLoading, isValidating, mutate: refreshMeetings } = useAuthedSWR(
    `/api/meetings?${meetingsParams}`, { keepPreviousData: false, revalidateOnFocus: true }
  )
  const { pages, total, nextChangeAt } = meetingsRes?.pagination || {}
  // Room presence can change between pagination and rendering a cached response.
  const now = Date.now()
  const meetings = (meetingsRes?.data || []).filter(meeting => meetingTimeline(meeting, now).period === filter.period)

  useEffect(() => {
    if (pages != null && page > Math.max(1, pages)) setPage(Math.max(1, pages))
  }, [page, pages])

  useEffect(() => {
    if (!nextChangeAt) return
    // Refresh once at the next start/end boundary, even on an empty Now tab.
    let timer
    const schedule = () => {
      const delay = Math.max(0, nextChangeAt - Date.now()) + 100
      // Browser timeouts are signed 32-bit milliseconds (about 25 days).
      timer = delay > 2147483647 ? setTimeout(schedule, 2147483647) : setTimeout(() => refreshMeetings(), delay)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [nextChangeAt, refreshMeetings])

  // RSVP mutation
  const respondMutation = useApiMutation({
    method: 'POST',
    onSuccess: (data) => {
      refreshMeetings()
      toast.success(`Meeting invitation ${data?.data?.status || 'updated'}`)
    },
    onError: (err) => {
      toast.error(err || 'Failed to respond to invitation')
    }
  })

  // Subscribe to real-time meeting updates
  useEffect(() => {
    if (!socket || !isConnected) return

    const handleMeetingUpdate = (data) => {
      console.log('🔄 [Meetings] Real-time update received:', data)
      refreshMeetings()
    }

    const unsub1 = onMeetingUpdate?.(handleMeetingUpdate)
    const unsub2 = subscribe?.(REALTIME_EVENTS.MEETING_CREATED, handleMeetingUpdate)
    const unsub3 = subscribe?.(REALTIME_EVENTS.MEETING_UPDATED, handleMeetingUpdate)
    const unsub4 = subscribe?.(REALTIME_EVENTS.MEETING_CANCELLED, handleMeetingUpdate)
    // Also listen for meeting-invite events
    const unsub5 = subscribe?.('meeting-invite', handleMeetingUpdate)
    const unsub6 = subscribe?.('meeting-response', handleMeetingUpdate)

    return () => {
      unsub1?.()
      unsub2?.()
      unsub3?.()
      unsub4?.()
      unsub5?.()
      unsub6?.()
    }
  }, [socket, isConnected, refreshMeetings, onMeetingUpdate, subscribe])

  const handleMeetingCreated = (newMeeting) => {
    refreshMeetings()
    setShowCreateModal(false)
    toast.success('Meeting scheduled successfully!')
  }

  const handleRespondToInvite = async (meetingId, response, reason = '') => {
    await respondMutation.execute(`/api/meetings/${meetingId}/respond`, { response, reason })
  }

  return (
    <div className="page-container">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <Heading1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            Meetings
            {total != null && (
              <span className="text-sm font-medium text-gray-500" aria-label={`${total} meetings`}>{total}</span>
            )}
          </Heading1>
        </div>

        <Button
          onPress={() => setShowCreateModal(true)}
          data-mira-control="navigation"
          color="primary"
          startContent={<HiOutlinePlus key="create-meeting-icon" className="w-5 h-5" />}
        >
          Schedule Meeting
        </Button>
      </div>

      {/* Background Refresh Indicator */}
      <BackgroundRefreshIndicator isValidating={isValidating} position="bar" />

      {/* Error State */}
      {error && !isLoading && (
        <DataErrorState
          message={error.message || 'Failed to load meetings'}
          onRetry={() => refreshMeetings()}
          title="Error loading meetings"
          className="mb-6"
        />
      )}

      <div data-dashboard-filters className="flex flex-col gap-3 pb-3 mb-3 xl:flex-row xl:items-center">
        <Tabs
          aria-label="Meeting time"
          selectedKey={filter.period}
          onSelectionChange={period => changeFilter({ period })}
          classNames={{
            base: 'max-w-full shrink-0',
            tabList: 'max-[420px]:!gap-0 max-[420px]:!p-1',
            tab: 'max-sm:!px-2 max-sm:!text-xs max-[420px]:!px-0.5'
          }}
        >
          {Object.entries(periods).map(([key, { label }]) => (
            <Tab key={key} title={label} />
          ))}
        </Tabs>

        <div className="flex flex-1 min-w-0 flex-col gap-2 md:flex-row md:items-center">
          <div className="input-with-icon min-w-0 flex-1">
            <HiOutlineMagnifyingGlass className="input-icon w-5 h-5" />
            <NativeInput
              type="search"
              aria-label="Search meetings"
              placeholder="Search meetings..."
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
              className="input input-search"
            />
          </div>
          <CompactSection title={hasFilters ? 'Meeting filters · Filtered' : 'Meeting filters'}>
            <div className="flex flex-wrap gap-2">
              <NativeSelect
                aria-label="Meeting type"
                value={filter.type}
                onChange={event => changeFilter({ type: event.target.value })}
                className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg bg-white text-gray-900"
              >
                <option value="all">All types</option>
                <option value="online">Online</option>
                <option value="offline">Offline</option>
              </NativeSelect>
              <NativeSelect
                aria-label="Your role"
                value={filter.view}
                onChange={event => changeFilter({ view: event.target.value })}
                className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg bg-white text-gray-900"
              >
                <option value="all">Any role</option>
                <option value="my-meetings">Organizing</option>
                <option value="invited">Invited</option>
              </NativeSelect>
            </div>
          </CompactSection>
        </div>
      </div>

      <section aria-label={`${periods[filter.period].label} meetings`} aria-busy={isLoading}>
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[...Array(6)].map((_, i) => (
              <Surface key={i} data-surface="raised" className="bg-[var(--color-bg-card)] rounded-2xl p-4 border border-[var(--color-border)] space-y-3">
                <Skeleton className="h-4 w-3/4 rounded" />
                <Skeleton className="h-3 w-1/2 rounded" />
                <Skeleton className="h-3 w-2/3 rounded" />
              </Surface>
            ))}
          </div>
        ) : error && !meetingsRes ? null : meetings.length === 0 ? (
          <div className="text-center py-12">
            <HiOutlineCalendarDays className="w-12 h-12 mx-auto text-gray-400 mb-4" />
            <Heading2 className="text-lg font-medium text-gray-800 mb-2">
              {filter.search || hasFilters ? 'No matching meetings' : periods[filter.period].empty}
            </Heading2>
            {filter.search || hasFilters ? (
              <Button variant="flat" onPress={() => {
                setSearchQuery('')
                changeFilter({ type: 'all', view: 'all', search: '' })
              }}>Clear filters</Button>
            ) : filter.period === 'upcoming' && (
              <p className="text-gray-500">Check Now for meetings in progress or Past for previous meetings.</p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {meetings.map(meeting => (
              <MeetingCard
                key={meeting._id}
                meeting={meeting}
                period={filter.period}
                onRespond={handleRespondToInvite}
                onEdit={setEditingMeeting}
              />
            ))}
          </div>
        )}

        {pages > 1 && (
          <div className="flex justify-center items-center gap-2 mt-6">
            <NativeButton
              aria-label="Previous page"
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
              className="p-2 rounded-lg border border-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <HiOutlineChevronLeft className="w-5 h-5 text-gray-600" />
            </NativeButton>
            <span className="text-sm text-gray-600">Page {page} of {pages}</span>
            <NativeButton
              aria-label="Next page"
              onClick={() => setPage(page + 1)}
              disabled={page >= pages}
              className="p-2 rounded-lg border border-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <HiOutlineChevronRight className="w-5 h-5 text-gray-600" />
            </NativeButton>
          </div>
        )}
      </section>

      {/* Create Meeting Modal */}
      {showCreateModal && (
        <CreateMeetingModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSuccess={handleMeetingCreated}
        />
      )}
      {editingMeeting && (
        <EditMeetingModal
          isOpen
          meeting={editingMeeting}
          onClose={() => setEditingMeeting(null)}
          onSuccess={() => refreshMeetings()}
        />
      )}
    </div>
  )
}
