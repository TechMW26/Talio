'use client'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import styles from '../sandbox.module.css'
import { Surface } from '@/components/ui/fernly'


import { Heading3, NativeButton, NativeInput } from '@/components/ui/fernly/native'
import { useState } from 'react'
import {
  HiOutlineChatBubbleLeft, HiOutlineHandThumbUp, HiOutlineHandThumbDown, HiOutlineTrash,
  HiOutlineChevronDown, HiOutlineChevronUp, HiOutlineLightBulb, HiOutlineCog6Tooth,
  HiOutlineCurrencyDollar, HiOutlineComputerDesktop, HiOutlineBuildingOffice2, HiOutlineUserGroup,
  HiOutlineCube, HiOutlineShieldCheck, HiOutlineGlobeAlt, HiOutlineAcademicCap
} from 'react-icons/hi2'
import { FaThumbtack, FaUserSecret, FaPaperPlane } from 'react-icons/fa'
import Loader from '@/components/ui/Loader'
import toast from '@/utils/toast'

const CATEGORIES = {
  'process_improvement': { label: 'Process', Icon: HiOutlineCog6Tooth },
  'cost_reduction': { label: 'Cost', Icon: HiOutlineCurrencyDollar },
  'technology': { label: 'Tech', Icon: HiOutlineComputerDesktop },
  'workplace': { label: 'Workplace', Icon: HiOutlineBuildingOffice2 },
  'customer_service': { label: 'Service', Icon: HiOutlineUserGroup },
  'product': { label: 'Product', Icon: HiOutlineCube },
  'safety': { label: 'Safety', Icon: HiOutlineShieldCheck },
  'environment': { label: 'Environment', Icon: HiOutlineGlobeAlt },
  'training': { label: 'Training', Icon: HiOutlineAcademicCap },
  'other': { label: 'Other', Icon: HiOutlineLightBulb }
}

const STATUS_STYLES = {
  'submitted': 'bg-blue-100 text-blue-800',
  'under_review': 'bg-yellow-100 text-yellow-800',
  'approved': 'bg-green-100 text-green-800',
  'rejected': 'bg-red-100 text-red-800',
  'implemented': 'bg-purple-100 text-purple-800',
  'on_hold': 'bg-gray-100 text-gray-800',
  'cancelled': 'bg-red-50 text-red-600'
}

const STATUS_LABELS = {
  'submitted': 'New',
  'under_review': 'Under Review',
  'approved': 'Approved',
  'rejected': 'Rejected',
  'implemented': 'Implemented',
  'on_hold': 'On Hold',
  'cancelled': 'Cancelled'
}

export default function IdeaCard({ idea, onVote, onPin, onDelete, isAdmin, onCommentAdded, phone }) {
  const [expanded, setExpanded] = useState(false)
  const [comments, setComments] = useState([])
  const [loadingComments, setLoadingComments] = useState(false)
  const [newComment, setNewComment] = useState('')
  const [submittingComment, setSubmittingComment] = useState(false)
  const [localCommentsCount, setLocalCommentsCount] = useState(idea.commentsCount || 0)

  const categoryInfo = CATEGORIES[idea.category] || CATEGORIES.other
  const statusStyle = STATUS_STYLES[idea.status] || STATUS_STYLES.submitted
  const statusLabel = STATUS_LABELS[idea.status] || 'New'

  const formatDate = (date) => {
    if (!date) return ''
    const d = new Date(date)
    const now = new Date()
    const diff = now - d
    const days = Math.floor(diff / (1000 * 60 * 60 * 24))

    if (days === 0) return 'Today'
    if (days === 1) return 'Yesterday'
    if (days < 7) return `${days} days ago`
    if (days < 30) return `${Math.floor(days / 7)} weeks ago`
    return phone ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : d.toLocaleDateString()
  }

  const loadComments = async () => {
    if (comments.length > 0 || loadingComments) return

    setLoadingComments(true)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(`/api/ideas/${idea._id}/comments`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const data = await res.json()
      if (data.success) {
        setComments(data.data || [])
      }
    } catch (error) {
      console.error('Error loading comments:', error)
    } finally {
      setLoadingComments(false)
    }
  }

  const handleExpand = () => {
    if (!expanded) {
      loadComments()
    }
    setExpanded(!expanded)
  }

  const handleAddComment = async () => {
    if (!newComment.trim()) return

    setSubmittingComment(true)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(`/api/ideas/${idea._id}/comments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ content: newComment })
      })

      const data = await res.json()
      if (data.success) {
        setComments(prev => [...prev, data.data])
        setNewComment('')
        // Update local comments count
        setLocalCommentsCount(data.commentsCount || (localCommentsCount + 1))
        // Notify parent if callback provided
        if (onCommentAdded) {
          onCommentAdded(idea._id, data.commentsCount)
        }
        toast.success('Comment added!')
      } else {
        toast.error(data.message || 'Failed to add comment')
      }
    } catch (error) {
      console.error('Error adding comment:', error)
      toast.error('Failed to add comment')
    } finally {
      setSubmittingComment(false)
    }
  }

  const voteScore = (idea.likes || 0) - (idea.dislikes || 0)

  return (
    <Surface className={`bg-white rounded-xl shadow-sm border transition-all ${idea.isPinned
        ? 'border-amber-300 ring-1 ring-amber-200'
        : 'border-gray-100 hover:shadow-md'
      }`}>
      {/* Pinned Badge */}
      {idea.isPinned && (
        <div className="bg-amber-50 px-4 py-2 rounded-t-xl border-b border-amber-200 flex items-center gap-2">
          <span className="text-xs font-medium text-amber-700">Pinned</span>
        </div>
      )}

      <div className={`${styles.idea} p-4`}>
        {/* Header */}
        <div className={`${styles.heading} flex items-start justify-between gap-3 mb-3`}>
          <div className="flex items-start gap-2 flex-1 min-w-0">
            <div className="w-8 h-8 bg-gray-100 rounded-lg flex items-center justify-center flex-shrink-0">
              <categoryInfo.Icon className="w-4 h-4 text-gray-600" />
            </div>
            <div className="flex-1 min-w-0">
              <Heading3 className="font-semibold text-gray-800 line-clamp-2 mb-1">
                {idea.title}
              </Heading3>
              <div className="flex items-center gap-2 flex-wrap">
                <span data-status={idea.status || 'submitted'} className={`px-2 py-0.5 text-xs font-medium rounded-full ${statusStyle}`}>
                  {statusLabel}
                </span>
                <span className="text-xs text-gray-500">
                  {formatDate(idea.createdAt)}
                </span>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1">
            {isAdmin && (
              <NativeButton
                onClick={() => onPin(idea._id)}
                className={`p-1.5 rounded-lg transition-colors ${idea.isPinned
                    ? 'text-amber-600 bg-amber-50'
                    : 'text-gray-400 hover:text-amber-600 hover:bg-amber-50'
                  }`}
                title={idea.isPinned ? 'Unpin' : 'Pin'}
              >
                <FaThumbtack className="w-3.5 h-3.5" />
              </NativeButton>
            )}
            {idea.isOwner && (
              <NativeButton
                onClick={() => onDelete(idea._id)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                title="Delete"
              >
                <HiOutlineTrash className="w-4 h-4" />
              </NativeButton>
            )}
          </div>
        </div>

        {/* Description */}
        <p className={`text-gray-600 text-sm mb-4 ${expanded ? '' : 'line-clamp-2'}`}>
          {idea.description}
        </p>

        {/* Author */}
        <div className={`${styles.author} flex items-center gap-2 mb-3 pb-3 border-b border-gray-100`}>
          {idea.isAnonymous ? (
            <>
              <div className="w-6 h-6 bg-gray-200 rounded-full flex items-center justify-center">
                <FaUserSecret className="w-3 h-3 text-gray-500" />
              </div>
              <span className="text-sm text-gray-500 italic">Anonymous</span>
            </>
          ) : (
            <>
              <div className="w-6 h-6 bg-blue-100 rounded-full flex items-center justify-center overflow-hidden">
                <ProfileAvatar person={idea.author} />
              </div>
              <span className="text-sm text-gray-700">
                {idea.author?.name || 'Unknown'}
              </span>
              {idea.author?.department && (
                <span className="text-xs text-gray-400">• {idea.author.department}</span>
              )}
            </>
          )}
        </div>

        {/* Stats and Actions */}
        <div className={`${styles.actions} flex items-center justify-between`}>
          {/* Vote buttons */}
          <div className="flex items-center gap-1 bg-gray-50 rounded-full px-1 py-0.5">
            <NativeButton
              aria-label="Upvote" aria-pressed={idea.userVote === 'upvote'}
              onClick={() => onVote(idea._id, idea.userVote === 'upvote' ? 'remove' : 'upvote')}
              className={`p-1.5 rounded-full transition-colors ${idea.userVote === 'upvote'
                  ? 'bg-green-100 text-green-600'
                  : 'hover:bg-gray-200 text-gray-500'
                }`}
            >
              <HiOutlineHandThumbUp className="w-4 h-4" />
            </NativeButton>
            <span className={`text-sm font-medium min-w-[20px] text-center ${voteScore > 0 ? 'text-green-600' : voteScore < 0 ? 'text-red-600' : 'text-gray-600'
              }`}>
              {voteScore}
            </span>
            <NativeButton
              aria-label="Downvote" aria-pressed={idea.userVote === 'downvote'}
              onClick={() => onVote(idea._id, idea.userVote === 'downvote' ? 'remove' : 'downvote')}
              className={`p-1.5 rounded-full transition-colors ${idea.userVote === 'downvote'
                  ? 'bg-red-100 text-red-600'
                  : 'hover:bg-gray-200 text-gray-500'
                }`}
            >
              <HiOutlineHandThumbDown className="w-4 h-4" />
            </NativeButton>
          </div>

          {/* Comments and Expand */}
          <div className="flex items-center gap-2">
            <NativeButton
              aria-label={`Comments (${localCommentsCount})`} aria-expanded={expanded}
              onClick={handleExpand}
              className="flex items-center gap-1 text-gray-500 hover:text-blue-600 transition-colors"
            >
              <HiOutlineChatBubbleLeft className="w-4 h-4" />
              <span className="text-sm">{localCommentsCount}</span>
            </NativeButton>

            <NativeButton
              aria-label={expanded ? 'Collapse idea' : 'Expand idea'} aria-expanded={expanded}
              onClick={handleExpand}
              className="p-1 rounded-lg hover:bg-gray-100 transition-colors"
            >
              {expanded ? (
                <HiOutlineChevronUp className="w-4 h-4 text-gray-400" />
              ) : (
                <HiOutlineChevronDown className="w-4 h-4 text-gray-400" />
              )}
            </NativeButton>
          </div>
        </div>

        {/* Expanded Content - Comments */}
        {expanded && (
          <div className="mt-4 pt-4 border-t border-gray-100">
            <h4 className="font-medium text-gray-800 mb-3 text-sm">
              Comments ({comments.length})
            </h4>

            {/* Comment List */}
            <div className="space-y-2 mb-3 max-h-48 overflow-y-auto">
              {loadingComments ? (
                <div className="flex justify-center py-4">
                  <Loader size="sm" />
                </div>
              ) : comments.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-3">
                  No comments yet
                </p>
              ) : (
                comments.map((comment, idx) => (
                  <div key={idx} className="flex gap-2 bg-gray-50 rounded-lg p-2">
                    <div className="w-6 h-6 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0">
                      {comment.isAnonymous ? (
                        <FaUserSecret className="w-3 h-3 text-gray-500" />
                      ) : <ProfileAvatar person={comment.author} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="text-xs font-medium text-gray-800">
                          {comment.isAnonymous ? 'Anonymous' :
                            comment.author ? `${comment.author.firstName} ${comment.author.lastName}` : 'Unknown'}
                        </span>
                        <span className="text-xs text-gray-400">
                          {formatDate(comment.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-gray-600">{comment.content}</p>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Add Comment */}
            <div className="flex gap-2">
              <NativeInput
                type="text"
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                placeholder="Add a comment..."
                className="flex-1 px-3 py-2 bg-white text-black border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-600 focus:border-blue-600 placeholder-gray-500"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleAddComment()
                  }
                }}
              />
              <NativeButton
                onClick={handleAddComment}
                disabled={submittingComment || !newComment.trim()}
                className="px-3 py-2 bg-blue-600 text-black rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {submittingComment ? (
                  <Loader size="xs" />
                ) : (
                  <FaPaperPlane className="w-4 h-4" />
                )}
              </NativeButton>
            </div>
          </div>
        )}
      </div>
    </Surface>
  )
}
