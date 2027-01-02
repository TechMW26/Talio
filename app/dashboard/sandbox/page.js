'use client'
import CompactSection from '@/components/mobile/CompactSection'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import styles from './sandbox.module.css'
import { SummaryCard, Surface } from '@/components/ui/fernly'


import { Heading1, NativeButton, NativeInput, Heading2, Heading3 } from '@/components/ui/fernly/native'
import { useState, useEffect, useMemo } from 'react'
import { Button } from '@/components/ui/fernly'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import { DataErrorState } from '@/components/ui/ErrorBoundary'
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator'
import {
  HiOutlineLightBulb,
  HiOutlinePlus,
  HiOutlineMagnifyingGlass,
  HiOutlineFunnel,
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlineUserCircle,
  HiOutlineChatBubbleLeft,
  HiOutlineHandThumbUp,
  HiOutlineHandThumbDown,
  HiOutlineEyeSlash,
  HiOutlineTrash,
  HiOutlineMapPin,
  HiOutlineBuildingOffice2,
  HiOutlineCheck
} from 'react-icons/hi2'
import { FaThumbtack, FaUserSecret, FaPaperPlane } from 'react-icons/fa'
import toast from '@/utils/toast'
import CreateIdeaModal from './components/CreateIdeaModal'
import IdeaCard from './components/IdeaCard'
import { Skeleton as TalioSkeleton } from '@/components/ui/AsciiLoading'

export default function SandboxPage() {
  const phone = useDashboardViewport() === 'phone'
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [filter, setFilter] = useState({
    tab: 'all',
    department: '',
    pinned: false
  })
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const limit = 20

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // User from localStorage
  const user = useMemo(() => {
    if (typeof window === 'undefined') return null
    try { return JSON.parse(localStorage.getItem('user')) } catch { return null }
  }, [])

  // Build SWR key with query params
  const swrKey = useMemo(() => {
    const params = new URLSearchParams({
      page: page.toString(),
      limit: limit.toString()
    })
    if (filter.tab !== 'all') params.append('tab', filter.tab)
    if (filter.department) params.append('department', filter.department)
    if (filter.pinned) params.append('pinned', 'true')
    if (debouncedSearch) params.append('search', debouncedSearch)
    return `/api/ideas?${params}`
  }, [page, limit, filter, debouncedSearch])

  // Fetch ideas with SWR
  const { data: res, error, isLoading, isValidating, mutate: refresh } = useAuthedSWR(swrKey)
  const ideas = Array.isArray(res?.data) ? res.data : []
  const departments = res?.departments || []
  const paginationData = res?.pagination || { total: 0, pages: 1 }

  // Mutations
  const voteMutation = useApiMutation({
    method: 'POST',
    onError: (msg) => toast.error(msg || 'Failed to vote'),
  })

  const pinMutation = useApiMutation({
    method: 'PUT',
    onError: (msg) => toast.error(msg || 'Failed to pin idea'),
  })

  const deleteMutation = useApiMutation({
    method: 'DELETE',
    onError: (msg) => toast.error(msg || 'Failed to delete idea'),
  })

  const handleIdeaCreated = () => {
    setShowCreateModal(false)
    toast.success('Idea submitted successfully!')
    refresh()
  }

  const handleVote = async (ideaId, type) => {
    const result = await voteMutation.execute(`/api/ideas/${ideaId}/vote`, { type })
    if (result?.success) {
      refresh(prev => ({
        ...prev,
        data: prev?.data?.map(idea =>
          idea._id === ideaId
            ? { ...idea, likes: result.data.likes, dislikes: result.data.dislikes, userVote: result.data.userVote }
            : idea
        )
      }), false)
    }
  }

  const handlePin = async (ideaId) => {
    const result = await pinMutation.execute(`/api/ideas/${ideaId}`, { action: 'pin' })
    if (result?.success) {
      toast.success(result.data.isPinned ? 'Idea pinned!' : 'Idea unpinned')
      refresh()
    }
  }

  const handleDelete = async (ideaId) => {
    if (!confirm('Are you sure you want to delete this idea?')) return
    const result = await deleteMutation.execute(`/api/ideas/${ideaId}`, null, { method: 'DELETE' })
    if (result?.success) {
      toast.success('Idea deleted')
      refresh()
    }
  }

  // Stats
  const myIdeas = ideas.filter(i => i.isOwner)
  const pinnedIdeas = ideas.filter(i => i.isPinned)
  const totalVotes = ideas.reduce((sum, i) => sum + (i.likes || 0), 0)

  const isAdmin = user?.role === 'admin' || user?.role === 'hr' || user?.role === 'department_head'

  const totals = <CompactSection tablet title="Idea totals">
    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-4 mb-4 sm:mb-6">
      <SummaryCard label="Total Ideas" value={ideas.length} />
      <SummaryCard label="My Ideas" value={myIdeas.length} />
      <SummaryCard label="Pinned" value={pinnedIdeas.length} />
      <SummaryCard label="Total Votes" value={totalVotes} />
    </div>
  </CompactSection>

  return (
    <div className={`page-container ${styles.page}`}>
      {/* Header */}
      <div className="flex items-center justify-between gap-2 md:gap-4 mb-6">
        <div>
          <Heading1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            Ideas Sandbox
          </Heading1>
          <BackgroundRefreshIndicator isValidating={isValidating} />
        </div>

        <NativeButton
          data-create-idea=""
          onClick={() => setShowCreateModal(true)}
          className={`flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${phone ? 'phone-primary' : 'bg-white text-black border border-gray-300 hover:bg-blue-600 hover:text-black hover:border-blue-600'}`}
        >
          <HiOutlinePlus className="w-5 h-5" />
          New Idea
        </NativeButton>
      </div>

      {!phone && totals}

      {/* Filters and Search */}
      <Surface data-dashboard-filters className={`${styles.controls} bg-white rounded-lg shadow-md p-3 sm:p-4 mb-4 sm:mb-6`}>
        <div className="flex flex-col md:flex-row gap-4">
          {/* Search */}
          <div className="input-with-icon flex-1">
            <HiOutlineMagnifyingGlass className="input-icon w-5 h-5" />
            <NativeInput
              type="search"
              aria-label="Search ideas"
              placeholder="Search ideas"
              value={searchQuery}
              onChange={(e) => { setPage(1); setSearchQuery(e.target.value) }}
              className="input input-search"
            />
          </div>

          {/* Filters */}
          <div className={`${styles.filters} idea-filters flex flex-wrap gap-2`} role="group" aria-label="Filter ideas">
            <Surface className="flex bg-white border border-gray-300 rounded-lg overflow-hidden">
              <NativeButton
                aria-pressed={filter.tab === 'all' && !(phone && filter.pinned)}
                onClick={() => { setPage(1); setFilter(prev => ({ ...prev, tab: 'all', pinned: !phone && prev.pinned })) }}
                className={`px-4 py-2.5 text-sm font-medium transition-colors ${filter.tab === 'all'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-gray-900 hover:bg-gray-50'
                  }`}
              >
                All Ideas
              </NativeButton>
              <NativeButton
                aria-pressed={filter.tab === 'my' && !(phone && filter.pinned)}
                onClick={() => { setPage(1); setFilter(prev => ({ ...prev, tab: 'my', pinned: !phone && prev.pinned })) }}
                className={`px-4 py-2.5 text-sm font-medium transition-colors ${filter.tab === 'my'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-gray-900 hover:bg-gray-50'
                  }`}
              >
                My Ideas
              </NativeButton>
            </Surface>

            <NativeButton
              aria-pressed={filter.pinned} onClick={() => { setPage(1); setFilter(prev => ({ ...prev, tab: phone ? 'all' : prev.tab, pinned: phone || !prev.pinned })) }}
              className={`px-4 py-2.5 border rounded-lg flex items-center gap-2 transition-colors ${filter.pinned
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-gray-300 bg-white text-gray-900 hover:bg-gray-50'
                }`}
            >
              {phone ? <FaThumbtack aria-hidden="true" /> : <HiOutlineFunnel className="w-4 h-4" />}
              Pinned
            </NativeButton>
          </div>
        </div>
      </Surface>

      {phone && totals}
      {/* Ideas List */}
      <div>
        <Heading2 className="hidden md:block text-lg font-semibold text-gray-800 mb-3">
          {filter.tab === 'my' ? 'My Ideas' : 'All Ideas'}
        </Heading2>

        {error ? (
          <DataErrorState message="Failed to load ideas" onRetry={() => refresh()} />
        ) : isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[...Array(6)].map((_, i) => (
              <Surface key={i} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                <TalioSkeleton className="h-4 bg-gray-200 rounded w-3/4 mb-3" />
                <TalioSkeleton className="h-3 bg-gray-200 rounded w-1/2 mb-2" />
                <TalioSkeleton className="h-3 bg-gray-200 rounded w-2/3" />
              </Surface>
            ))}
          </div>
        ) : ideas.length === 0 ? (
          <Surface className="text-center py-12 bg-white rounded-xl shadow-sm border border-gray-100">
            <HiOutlineLightBulb className="w-16 h-16 mx-auto text-gray-300 mb-4" />
            <Heading3 className="text-lg font-medium text-gray-800 mb-2">
              No ideas found
            </Heading3>
            <p className="text-gray-500 mb-4">
              {searchQuery ? 'Try adjusting your search' : 'Be the first to share an innovative idea!'}
            </p>
            <Button
              onPress={() => setShowCreateModal(true)}
              color="primary"
              startContent={<HiOutlinePlus className="w-5 h-5" />}
            >
              Share an Idea
            </Button>
          </Surface>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 md:gap-4">
            {ideas.map(idea => (
              <IdeaCard
                key={idea._id}
                phone={phone}
                idea={idea}
                onVote={handleVote}
                onPin={handlePin}
                onDelete={handleDelete}
                isAdmin={isAdmin}
                onCommentAdded={(ideaId, newCount) => {
                  refresh(prev => ({
                    ...prev,
                    data: prev?.data?.map(i =>
                      i._id === ideaId ? { ...i, commentsCount: newCount } : i
                    )
                  }), false)
                }}
              />
            ))}
          </div>
        )}

        {/* Pagination */}
        {paginationData.pages > 1 && (
          <div className="flex justify-center items-center gap-2 mt-6">
            <NativeButton
              onClick={() => setPage(p => p - 1)}
              disabled={page === 1}
              className="p-2 rounded-lg border border-gray-200 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100"
            >
              <HiOutlineChevronLeft className="w-5 h-5 text-gray-600" />
            </NativeButton>
            <span className="text-sm text-gray-600">
              Page {page} of {paginationData.pages}
            </span>
            <NativeButton
              onClick={() => setPage(p => p + 1)}
              disabled={page === paginationData.pages}
              className="p-2 rounded-lg border border-gray-200 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100"
            >
              <HiOutlineChevronRight className="w-5 h-5 text-gray-600" />
            </NativeButton>
          </div>
        )}
      </div>

      {/* Create Idea Modal */}
      {showCreateModal && (
        <CreateIdeaModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSuccess={handleIdeaCreated}
        />
      )}
    </div>
  )
}

