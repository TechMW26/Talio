'use client'
import { getDateKeyInTimezone } from '@/lib/timezone'
import { useCompanyTimezone } from '@/contexts/CompanyTimezoneContext'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { DialogSurface } from '@/components/ui/fernly'
import { Surface } from '@/components/ui/fernly'



import UploadButton from '@/components/ui/UploadButton'
import { Heading1, NativeButton, Heading2, NativeInput, Heading3 } from '@/components/ui/fernly/native'
import BackIcon from '@/components/ui/BackIcon'
import styles from './chat.module.css'

import { normalizePresenceUpdates } from '@/lib/chatPresence'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { FaUserPlus, FaUsers, FaTimes, FaFile, FaImage, FaFilePdf, FaUser, FaComments, FaArrowDown } from 'react-icons/fa'
import { useSocket } from '@/contexts/SocketContext'
import { useUnreadMessages } from '@/contexts/UnreadMessagesContext'
import { useTheme } from '@/contexts/ThemeContext'
import ConversationList, { otherParticipant, conversationName, withLatestMessage } from '@/components/chat/ConversationList'
import { FiEdit, FiUsers } from 'react-icons/fi'
import MemberAvatar from '@/components/chat/MemberAvatar'
import { playNotificationSound } from '@/utils/audio'
import toast from '@/utils/toast'
import { Modal as Modal } from '@/components/ui/fernly'
import { ModalContent, ModalHeader, ModalBody, ModalFooter, Button, Input, Checkbox } from '@/components/ui/fernly'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useEmployeeDirectorySearch from '@/hooks/useEmployeeDirectorySearch'
import { uploadAuthenticatedFile } from '@/lib/client/uploadFile'

export default function ChatPage() {
  const companyZone = useCompanyTimezone()
  // --- SWR: Initial data loads ---
  const { data: chatsRes, error: chatsError, isLoading: chatsLoading, mutate: refreshChats } = useAuthedSWR('/api/chat')
  const currentUserId = useMemo(() => chatsRes?.currentUserId || null, [chatsRes])

  const [chats, setChats] = useState([])
  const [selectedChat, setSelectedChat] = useState(null)
  const [messages, setMessages] = useState([])
  const [message, setMessage] = useState('')
  const [historyState, setHistoryState] = useState('idle')
  const [retry, setRetry] = useState(0)
  const activeId = useRef(null)
  const drafts = useRef(new Map())
  const [employeeSearchQuery, setEmployeeSearchQuery] = useState('')
  const [sending, setSending] = useState(false)
  const [showNewChatModal, setShowNewChatModal] = useState(false)
  const [showGroupModal, setShowGroupModal] = useState(false)
  const [selectedEmployees, setSelectedEmployees] = useState([])
  const [groupName, setGroupName] = useState('')
  const [presenceByEmployee, setPresenceByEmployee] = useState({})
  const [uploadingFile, setUploadingFile] = useState(false)
  const [lightboxImage, setLightboxImage] = useState(null)
  const [typingUsers, setTypingUsers] = useState({})
  const [showScrollButton, setShowScrollButton] = useState(false)
  const [isUserScrolling, setIsUserScrolling] = useState(false)
  const [replyingTo, setReplyingTo] = useState(null)
  const [showReactionPicker, setShowReactionPicker] = useState(null)
  const [swipedMessage, setSwipedMessage] = useState(null)
  const [showMembersModal, setShowMembersModal] = useState(false)
  const [memberSearchQuery, setMemberSearchQuery] = useState('')
  const [showAddMembersModal, setShowAddMembersModal] = useState(false)
  const [addMemberSearchQuery, setAddMemberSearchQuery] = useState('')
  const [selectedAddMembers, setSelectedAddMembers] = useState([])
  const [addingMembers, setAddingMembers] = useState(false)
  const [deletingGroup, setDeletingGroup] = useState(false)
  const { employees, isLoading: employeesLoading } = useEmployeeDirectorySearch({
    enabled: showNewChatModal || showGroupModal || showAddMembersModal,
    query: employeeSearchQuery,
    limit: 100,
    includeAdmins: true,
  })
  const messagesEndRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const fileInputRef = useRef(null)
  const typingTimeoutRef = useRef(null)
  const touchStartX = useRef(0)
  const touchStartY = useRef(0)
  const longPressTimer = useRef(null)
  const { currentTheme, themes } = useTheme()



  // Available reactions
  const reactions = ['👍', '❤️', '😂', '😮', '😢', '🙏']

  // Get Socket.IO context
  // Note: sendMessage is removed - server now broadcasts messages automatically
  const { isConnected, joinChat, leaveChat, onNewMessage, sendTyping, sendStopTyping, onUserTyping, onUserStopTyping, onMessageReaction, onMessageDeleted, requestPresence, onPresenceStatus, onPresenceUpdate } = useSocket()

  // Get unread messages context
  const { markChatAsRead, unreadChats } = useUnreadMessages()

  // Seed local chats state from SWR data
  useEffect(() => {
    if (chatsRes?.data) {
      setChats(chatsRes.data)
    }
  }, [chatsRes])

  const selectThread = useCallback(chat => {
    const id = chat?._id || null
    if (id === activeId.current) return
    activeId.current = id
    setSelectedChat(chat)
    setMessages([])
    setHistoryState(id ? 'loading' : 'idle')
    setMessage(drafts.current.get(id) || '')
    setReplyingTo(null)
    setTypingUsers({})
    setShowReactionPicker(null)
    setShowMembersModal(false)
    setShowAddMembersModal(false)
    setLightboxImage(null)
    setIsUserScrolling(false)
    setShowScrollButton(false)
    clearTimeout(typingTimeoutRef.current)
  }, [])

  const openThread = chat => {
    if (!activeId.current && window.matchMedia('(max-width: 1023px), (pointer: coarse) and (hover: none)').matches) {
      window.history.pushState({ talioThread: chat._id }, '', window.location.href)
    }
    selectThread(chat)
  }

  const backToChats = () => {
    if (window.history.state?.talioThread) window.history.back()
    selectThread(null)
  }

  useEffect(() => {
    const restore = event => selectThread(chats.find(chat => chat._id === event.state?.talioThread) || null)
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [chats, selectThread])

  const chatId = selectedChat?._id
  const paneRef = useRef(null)

  // Some mobile browsers resize only the visual viewport for the keyboard.
  useEffect(() => {
    const viewport = window.visualViewport
    const pane = paneRef.current
    if (!chatId || !viewport || !pane) return
    const fitKeyboard = () => {
      const inset = viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0
      pane.style.setProperty('--keyboard-inset', inset + 'px')
    }
    fitKeyboard()
    viewport.addEventListener('resize', fitKeyboard)
    viewport.addEventListener('scroll', fitKeyboard)
    return () => {
      viewport.removeEventListener('resize', fitKeyboard)
      viewport.removeEventListener('scroll', fitKeyboard)
      pane.style.removeProperty('--keyboard-inset')
    }
  }, [chatId])

  useEffect(() => {
    if (!chatId || !isConnected) return
    joinChat(chatId)
    return () => leaveChat(chatId)
  }, [chatId, isConnected, joinChat, leaveChat])

  // History is available over HTTP even when the socket is reconnecting.
  useEffect(() => {
    if (!chatId) return
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        const token = localStorage.getItem('token')
        const response = await fetch(`/api/chat/${chatId}/messages`, {
          signal, headers: { Authorization: `Bearer ${token}` },
        })
        const result = await response.json()
        if (signal.aborted || activeId.current !== chatId) return
        if (!response.ok || !result.success) throw new Error('History unavailable')
        // Keep messages received while this request was in flight.
        setMessages(current => {
          const ids = new Set(result.data.map(msg => msg._id))
          return [...result.data, ...current.filter(msg => !ids.has(msg._id))]
        })
        setHistoryState('ready')
        markChatAsRead(chatId)
      } catch {
        if (!signal.aborted && activeId.current === chatId) setHistoryState('error')
      }
    }
    load()
    return () => controller.abort()
  }, [chatId, retry, markChatAsRead])

  useEffect(() => onNewMessage(({ chatId: source, message: incoming }) => {
    if (!incoming) return
    setChats(prev => withLatestMessage(prev, source, incoming))
    if (source !== activeId.current) return
    setMessages(prev => prev.some(msg => msg._id === incoming._id) ? prev : [...prev, incoming])
    if ((incoming.sender?._id || incoming.sender) !== currentUserId) {
      playNotificationSound()
      markChatAsRead(source)
    }
  }), [onNewMessage, currentUserId, markChatAsRead])

  // WebSocket: Listen for typing indicators
  useEffect(() => {
    if (!selectedChat) return

    const unsubscribeTyping = onUserTyping((data) => {
      const { userId, userName, chatId } = data
      if (chatId === selectedChat._id && userId !== currentUserId) {
        setTypingUsers(prev => ({ ...prev, [userId]: userName }))
      }
    })

    const unsubscribeStopTyping = onUserStopTyping((data) => {
      const { userId, chatId } = data
      if (chatId === selectedChat._id) {
        setTypingUsers(prev => {
          const newTyping = { ...prev }
          delete newTyping[userId]
          return newTyping
        })
      }
    })

    // Listen for message reactions
    const unsubscribeReaction = onMessageReaction?.((data) => {
      if (data.chatId === selectedChat?._id) {
        setMessages(prev => prev.map(msg =>
          msg._id === data.messageId ? data.message : msg
        ))
      }
    })

    // Listen for message deletions
    const unsubscribeDelete = onMessageDeleted?.((data) => {
      if (data.chatId === selectedChat?._id) {
        setMessages(prev => prev.filter(msg => msg._id !== data.messageId))
      }
    })

    return () => {
      unsubscribeTyping?.()
      unsubscribeStopTyping?.()
      unsubscribeReaction?.()
      unsubscribeDelete?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChat?._id, currentUserId])

  // WebSocket: Presence updates
  useEffect(() => {
    const unsubscribeStatus = onPresenceStatus?.((data) => {
      const updates = data?.employees || []
      updatePresenceState(updates)
    })

    const unsubscribeUpdate = onPresenceUpdate?.((data) => {
      const updates = data?.employeeId ? [data] : data?.employees || []
      updatePresenceState(updates)
    })

    return () => {
      unsubscribeStatus?.()
      unsubscribeUpdate?.()
    }
  }, [onPresenceStatus, onPresenceUpdate])

  const getOtherParticipant = useCallback(chat => otherParticipant(chat, currentUserId), [currentUserId])

  // Request presence for selected direct chat
  useEffect(() => {
    if (!selectedChat || selectedChat.isGroup) return
    const other = getOtherParticipant(selectedChat)
    if (other?._id) {
      requestPresence?.([other._id])
    }
  }, [selectedChat, requestPresence, currentUserId, getOtherParticipant])

  // Auto-scroll to bottom when messages change (only if user is not scrolling up)
  useEffect(() => {
    if (!isUserScrolling) {
      scrollToBottom('auto') // Use instant scroll for initial load
    }
  }, [messages, isUserScrolling])

  // Detect scroll position to show/hide scroll-to-bottom button
  const handleScroll = () => {
    if (!messagesContainerRef.current) return

    const { scrollTop, scrollHeight, clientHeight } = messagesContainerRef.current
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 100

    setShowScrollButton(!isNearBottom)
    setIsUserScrolling(!isNearBottom)
  }

  const scrollToBottom = (behavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior })
    setShowScrollButton(false)
    setIsUserScrolling(false)
  }

  // Touch handlers for swipe to reply
  const handleTouchStart = (e, msg) => {
    touchStartX.current = e.touches[0].clientX
    touchStartY.current = e.touches[0].clientY

    // Start long press timer
    longPressTimer.current = setTimeout(() => {
      setShowReactionPicker(msg._id)
    }, 500)
  }

  const handleTouchMove = (e, msg) => {
    // Cancel long press if user moves
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
    }

    const touchX = e.touches[0].clientX
    const touchY = e.touches[0].clientY
    const deltaX = touchX - touchStartX.current
    const deltaY = touchY - touchStartY.current

    // Only trigger swipe if horizontal movement is greater than vertical
    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 50) {
      setSwipedMessage(msg._id)
    }
  }

  const handleTouchEnd = (e, msg) => {
    // Cancel long press timer
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
    }

    const touchX = e.changedTouches[0].clientX
    const deltaX = touchX - touchStartX.current

    // Swipe right to reply (for received messages on left, swipe right)
    // Swipe left to reply (for sent messages on right, swipe left)
    const isMine = (msg.sender?._id || msg.sender) === currentUserId
    const swipeThreshold = 80

    if (!isMine && deltaX > swipeThreshold) {
      // Swiped right on received message
      setReplyingTo(msg)
      setSwipedMessage(null)
    } else if (isMine && deltaX < -swipeThreshold) {
      // Swiped left on sent message
      setReplyingTo(msg)
      setSwipedMessage(null)
    } else {
      setSwipedMessage(null)
    }
  }

  // Add reaction to message
  const handleReaction = async (messageId, reaction) => {
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/chat/${selectedChat._id}/messages/${messageId}/react`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reaction })
      })
      const result = await response.json()

      if (result.success) {
        // Update message locally
        setMessages(prev => prev.map(msg =>
          msg._id === messageId ? result.data : msg
        ))
      }
    } catch (error) {
      console.error('Error adding reaction:', error)
    } finally {
      setShowReactionPicker(null)
    }
  }

  // Delete message
  const handleDeleteMessage = async (messageId) => {
    if (!confirm('Delete this message?')) return

    try {
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/chat/${selectedChat._id}/messages/${messageId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const result = await response.json()

      if (result.success) {
        // Remove message locally
        setMessages(prev => prev.filter(msg => msg._id !== messageId))
      }
    } catch (error) {
      console.error('Error deleting message:', error)
    } finally {
      setShowReactionPicker(null)
    }
  }



  const handleSendMessage = async () => {
    if (!message.trim() || !selectedChat || sending) return

    // Stop typing indicator
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
      sendStopTyping(selectedChat._id, currentUserId)
    }

    setSending(true)
    const messageContent = message
    const replyToMessage = replyingTo
    drafts.current.delete(selectedChat._id)
    setMessage('')
    setReplyingTo(null) // Clear reply

    try {
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/chat/${selectedChat._id}/messages`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: messageContent,
          replyTo: replyToMessage?._id
        })
      })
      const result = await response.json()
      if (result.success) {
        setChats(prev => withLatestMessage(prev, selectedChat._id, result.data))
        if (activeId.current === selectedChat._id) {
          setMessages(prev => prev.some(msg => msg._id === result.data._id) ? prev : [...prev, result.data])
        }
      } else throw new Error('Could not send message')
    } catch {
      toast.error('Could not send message')
      const draft = [messageContent, drafts.current.get(selectedChat._id)].filter(Boolean).join(' ')
      drafts.current.set(selectedChat._id, draft)
      if (activeId.current === selectedChat._id) {
        setMessage(draft)
        setReplyingTo(replyToMessage)
      }
    } finally {
      setSending(false)
    }
  }

  // Handle typing indicator
  const handleTyping = () => {
    if (!selectedChat || !currentUserId) return

    // Get current user name
    const userData = localStorage.getItem('user')
    const userName = userData ? JSON.parse(userData).firstName : 'User'

    // Send typing indicator
    sendTyping(selectedChat._id, currentUserId, userName)

    // Clear existing timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
    }

    // Set timeout to stop typing after 2 seconds of inactivity
    typingTimeoutRef.current = setTimeout(() => {
      sendStopTyping(selectedChat._id, currentUserId)
    }, 2000)
  }

  const handleFileUpload = async (e) => {
    const file = e.target.files[0]
    if (!file || !selectedChat) return
    setUploadingFile(true)
    try {
      const token = localStorage.getItem('token')
      const uploadResult = await uploadAuthenticatedFile(file, { category: 'chat', token })

      if (uploadResult.success) {
        const response = await fetch(`/api/chat/${selectedChat._id}/messages`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: `Sent a file: ${uploadResult.data.fileName}`,
            fileUrl: uploadResult.data.fileUrl,
            fileId: uploadResult.data.fileId,
            fileName: uploadResult.data.fileName,
            fileType: uploadResult.data.fileType,
            fileSize: uploadResult.data.fileSize
          })
        })
        const result = await response.json()
        if (result.success) {
          if (activeId.current === selectedChat._id) {
            setMessages(prev => prev.some(msg => msg._id === result.data._id) ? prev : [...prev, result.data])
          }
          refreshChats()
        }
      }
    } catch (error) {
      console.error('Error:', error)
    } finally {
      setUploadingFile(false)
    }
  }

  const updatePresenceState = (updates) => {
    updates = normalizePresenceUpdates(updates)
    if (!updates || updates.length === 0) return
    setPresenceByEmployee(prev => {
      const next = { ...prev }
      updates.forEach(update => {
        if (!update?.employeeId) return
        next[update.employeeId] = {
          isOnline: !!update.isOnline,
          lastSeenAt: update.lastSeenAt || null
        }
      })
      return next
    })
  }

  const handleCreateChat = async (employeeId) => {
    try {
      const token = localStorage.getItem('token')
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isGroup: false, participants: [employeeId] })
      })
      const result = await response.json()
      if (result.success) {
        refreshChats()
        openThread(result.data)
        setShowNewChatModal(false)
      }
    } catch (error) {
      console.error('Error:', error)
    }
  }

  const handleCreateGroup = async () => {
    if (!groupName.trim() || selectedEmployees.length === 0) return
    try {
      const token = localStorage.getItem('token')
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isGroup: true, participants: selectedEmployees, name: groupName })
      })
      const result = await response.json()
      if (result.success) {
        refreshChats()
        openThread(result.data)
        setShowGroupModal(false)
        setGroupName('')
        setSelectedEmployees([])
      }
    } catch (error) {
      console.error('Error:', error)
    }
  }

  const handleAddMembers = async () => {
    if (!selectedChat?.isGroup || selectedAddMembers.length === 0) return
    try {
      setAddingMembers(true)
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/chat/${selectedChat._id}/members`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ participants: selectedAddMembers })
      })
      const result = await response.json()
      if (result.success) {
        toast.success('Members added successfully')
        setShowAddMembersModal(false)
        setSelectedAddMembers([])
        setAddMemberSearchQuery('')
        // Re-fetch the chat to reflect the new participants.
        const refreshed = await fetch(`/api/chat/${selectedChat._id}`).then(r => r.json())
        if (refreshed?._id === activeId.current) setSelectedChat(refreshed)
        await refreshChats()
      } else {
        toast.error(result.message || 'Failed to add members')
      }
    } catch (error) {
      console.error('Error adding members:', error)
      toast.error('Failed to add members')
    } finally {
      setAddingMembers(false)
    }
  }

  const handleDeleteGroup = async () => {
    if (!selectedChat?.isGroup) return
    if (!confirm('Delete this group and its messages for everyone? This cannot be undone.')) return
    try {
      setDeletingGroup(true)
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/chat/${selectedChat._id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const result = await response.json()
      if (result.success) {
        toast.success('Group deleted')
        backToChats()
        setShowMembersModal(false)
        setShowAddMembersModal(false)
        await refreshChats()
      } else {
        toast.error(result.message || 'Failed to delete group')
      }
    } catch (error) {
      console.error('Error deleting group:', error)
      toast.error('Failed to delete group')
    } finally {
      setDeletingGroup(false)
    }
  }

  // Robust admin check: normalize ids to strings and also treat the group creator as admin.
  const isGroupAdmin = useCallback((chat) => {
    if (!chat?.isGroup) return false
    const adminId = chat.admin?._id ?? chat.admin ?? chat.createdBy ?? null
    if (!adminId || !currentUserId) return false
    return String(adminId) === String(currentUserId)
  }, [currentUserId])

  const getGroupAdminName = (chat) => {
    const adminId = chat?.admin?._id ?? chat?.admin ?? chat?.createdBy ?? null
    const admin = chat?.participants?.find(p => String(p._id || p) === String(adminId))
      || (chat?.admin && typeof chat.admin === 'object' ? chat.admin : null)
    return `${admin?.firstName || ''} ${admin?.lastName || ''}`.trim() || 'the group admin'
  }

  const getChatName = chat => conversationName(chat, currentUserId)

  const getPresenceText = (chat) => {
    if (!chat || chat.isGroup) return null
    const other = getOtherParticipant(chat)
    const otherId = other?._id?.toString?.() || other?._id
    const presence = otherId ? presenceByEmployee[otherId] : null
    if (presence?.isOnline) return 'Online'
    if (presence?.lastSeenAt) return `Last seen ${formatLastSeen(presence.lastSeenAt)}`
    return 'Offline'
  }

  const getFileIcon = (fileType) => {
    if (fileType?.startsWith('image/')) return <FaImage className="text-blue-500 text-2xl" />
    if (fileType === 'application/pdf') return <FaFilePdf className="text-red-500 text-2xl" />
    return <FaFile className="text-gray-500 text-2xl" />
  }

  const formatFileSize = (bytes) => {
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }

  const formatMessageTime = (date) => {
    const d = new Date(date)
    const now = new Date()
    const diffDays = (Date.parse(getDateKeyInTimezone(now, companyZone)) - Date.parse(getDateKeyInTimezone(d, companyZone))) / 86400000

    // If today, show time
    if (diffDays === 0) {
      return d.toLocaleTimeString('en-US', { timeZone: companyZone, hour: '2-digit', minute: '2-digit' })
    }
    // If yesterday
    if (diffDays === 1) {
      return 'Yesterday ' + d.toLocaleTimeString('en-US', { timeZone: companyZone, hour: '2-digit', minute: '2-digit' })
    }
    // If within a week, show day name
    if (diffDays < 7) {
      return d.toLocaleDateString('en-US', { timeZone: companyZone, weekday: 'short' }) + ' ' + d.toLocaleTimeString('en-US', { timeZone: companyZone, hour: '2-digit', minute: '2-digit' })
    }
    // Otherwise show date
    return d.toLocaleDateString('en-US', { timeZone: companyZone, month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString('en-US', { timeZone: companyZone, hour: '2-digit', minute: '2-digit' })
  }

  const formatLastSeen = (date) => {
    if (!date) return 'recently'
    const d = new Date(date)
    const now = new Date()
    const diffMs = now - d
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMs / 3600000)
    const diffDays = Math.floor(diffMs / 86400000)

    if (diffMins < 1) return 'just now'
    if (diffMins < 60) return `${diffMins}m ago`
    if (diffHours < 24) return d.toLocaleTimeString('en-US', { timeZone: companyZone, hour: '2-digit', minute: '2-digit' })
    if (diffDays < 7) return d.toLocaleDateString('en-US', { timeZone: companyZone, weekday: 'short', hour: '2-digit', minute: '2-digit' })
    return d.toLocaleDateString('en-US', { timeZone: companyZone, month: 'short', day: 'numeric', year: 'numeric' })
  }

  const getDateSeparator = (date) => {
    const d = new Date(date)
    const now = new Date()
    const diffDays = (Date.parse(getDateKeyInTimezone(now, companyZone)) - Date.parse(getDateKeyInTimezone(d, companyZone))) / 86400000

    if (diffDays === 0) return 'Today'
    if (diffDays === 1) return 'Yesterday'
    if (diffDays < 7) return d.toLocaleDateString('en-US', { timeZone: companyZone, weekday: 'long' })
    return d.toLocaleDateString('en-US', { timeZone: companyZone, month: 'long', day: 'numeric', year: 'numeric' })
  }

  const filteredEmployees = employeeSearchQuery.trim()
    ? employees.filter(emp =>
      `${emp.firstName} ${emp.lastName}`.toLowerCase().includes(employeeSearchQuery.toLowerCase()) ||
      emp.email?.toLowerCase().includes(employeeSearchQuery.toLowerCase()) ||
      emp.employeeCode?.toLowerCase().includes(employeeSearchQuery.toLowerCase())
    )
    : employees.slice(0, 10) // Show first 10 employees by default

  return (
    <div className={`${styles.page} dashboard-page-canvas`} data-conversation-open={Boolean(selectedChat)}>
      <div className={styles.toolbar}>
        <Heading1>Messages</Heading1>
        <div className="flex gap-2">
          <NativeButton preserveNativeStyle type="button" title="New chat" aria-label="New chat" onClick={() => setShowNewChatModal(true)}><FiEdit /></NativeButton>
          <NativeButton preserveNativeStyle type="button" title="New group" aria-label="New group" onClick={() => setShowGroupModal(true)}><FiUsers /></NativeButton>
        </div>
      </div>
      <div className={styles.shell}>
        <div className={styles.layout}>
          <div className={styles.rail}>
            <ConversationList chats={chats} employeeId={currentUserId} unread={unreadChats}
              presence={presenceByEmployee} selectedId={selectedChat?._id} onSelect={openThread}
              loading={chatsLoading} error={chatsError || chatsRes?.success === false}
              retry={() => refreshChats()} onNew={() => setShowNewChatModal(true)} />
          </div>
          <div className={styles.pane} ref={paneRef}>
            {selectedChat ? (
              <>
                <div className={styles.threadBar}>
                  <NativeButton preserveNativeStyle type="button" onClick={backToChats} className={styles.back} title="Back to chats" aria-label="Back to chats">
                    <BackIcon className="text-xl" />
                  </NativeButton>
                  {selectedChat.isGroup ? <FiUsers className="shrink-0" /> : <ProfileAvatar person={getOtherParticipant(selectedChat)} size={38} />}
                  <div className="flex-1 min-w-0">
                    <Heading3 className="font-semibold text-base truncate">{getChatName(selectedChat)}</Heading3>
                    <p className="text-xs truncate">{selectedChat.isGroup ? (selectedChat.participants?.length || 0) + ' members' : getPresenceText(selectedChat)}</p>
                  </div>
                  {/* View Members Button - Only for group chats */}
                  {selectedChat.isGroup && (
                    <NativeButton
                      onClick={() => setShowMembersModal(true)}
                      className="p-2 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-full transition-colors"
                      title="View Members"
                    >
                      <FaUsers className="text-lg" />
                    </NativeButton>
                  )}
                </div>

                {/* Messages Area - Clean white background with scroll */}
                <div
                  ref={messagesContainerRef}
                  onScroll={handleScroll}
                  className={`${styles.messages} flex-1 overflow-y-auto overflow-x-hidden px-4 py-6 md:px-6 space-y-4 min-h-0`}
                >
                  {historyState === 'error' && <div role="alert" className="text-center text-sm">
                    Couldn’t load messages. <NativeButton preserveNativeStyle type="button" className="underline" onClick={() => { setHistoryState('loading'); setRetry(n => n + 1) }}>Try again</NativeButton>
                  </div>}
                  {historyState === 'loading' && <div role="status" className="text-center text-sm">Loading messages…</div>}
                  {historyState === 'ready' && messages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-gray-400">
                      <FaComments className="text-5xl mb-3 opacity-30" />
                      <p className="text-sm text-gray-400">No messages yet. Start the conversation!</p>
                    </div>
                  ) : (
                    messages.map((msg, idx) => {
                      const isMine = (msg.sender?._id || msg.sender) === currentUserId
                      const showDateSeparator = idx === 0 || getDateSeparator(messages[idx - 1].createdAt) !== getDateSeparator(msg.createdAt)

                      return (
                        <div key={msg._id || idx}>
                          {/* Date separator */}
                          {showDateSeparator && (
                            <div className="flex justify-center mb-4 mt-2">
                              <span className="text-xs text-gray-400 bg-gray-100 px-3 py-1 rounded-full">
                                {getDateSeparator(msg.createdAt)}
                              </span>
                            </div>
                          )}

                          <div className={`flex ${isMine ? 'justify-end' : 'justify-start'} mb-3 relative`}>
                            {/* Swipe Reply Indicator */}
                            {swipedMessage === msg._id && (
                              <div className={`absolute top-1/2 -translate-y-1/2 ${isMine ? 'right-full mr-2' : 'left-full ml-2'}`}>
                                <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                                </svg>
                              </div>
                            )}

                            <div
                              className={`max-w-[80%] sm:max-w-sm ${isMine ? '' : 'flex items-start gap-2.5'} transition-transform duration-200`}
                              style={{
                                transform: swipedMessage === msg._id
                                  ? isMine ? 'translateX(-30px)' : 'translateX(30px)'
                                  : 'translateX(0)'
                              }}
                              onTouchStart={(e) => handleTouchStart(e, msg)}
                              onTouchMove={(e) => handleTouchMove(e, msg)}
                              onTouchEnd={(e) => handleTouchEnd(e, msg)}
                            >
                              {!isMine && selectedChat.isGroup && <ProfileAvatar person={msg.sender} size={32} />}
                              <div className="flex-1 min-w-0 relative">
                                {msg.fileUrl ? (
                                  <div className={styles.bubble} data-mine={isMine}>
                                    {/* Reply Preview */}
                                    {msg.replyTo && (
                                      <div className={`mb-2 pb-2 border-l-2 pl-2 ${isMine ? 'border-white/50' : 'border-gray-300'}`}>
                                        <p className="text-xs opacity-75 font-semibold">{msg.replyTo.sender?.firstName || 'User'}</p>
                                        <p className="text-xs opacity-75 truncate">{msg.replyTo.content || 'File'}</p>
                                      </div>
                                    )}

                                    {msg.fileType?.startsWith('image/') ? (
                                      <img
                                        src={msg.fileUrl}
                                        alt={msg.fileName}
                                        className="max-w-full rounded-lg mb-2 cursor-pointer hover:opacity-90 transition-opacity"
                                        onClick={() => setLightboxImage(msg.fileUrl)}
                                      />
                                    ) : (
                                      <div className="flex items-center gap-3">
                                        {getFileIcon(msg.fileType)}
                                        <div className="flex-1 min-w-0">
                                          <p className="text-sm font-semibold truncate">{msg.fileName}</p>
                                          <p className="text-xs opacity-75">{formatFileSize(msg.fileSize)}</p>
                                        </div>
                                      </div>
                                    )}
                                    {msg.content && <p className="text-[15px] leading-relaxed mb-1">{msg.content}</p>}
                                    <p className="text-xs mt-1 opacity-75">{formatMessageTime(msg.createdAt)}</p>

                                    {/* Reactions */}
                                    {msg.reactions && msg.reactions.length > 0 && (
                                      <div className="flex gap-1 mt-2 flex-wrap">
                                        {Object.entries(
                                          msg.reactions.reduce((acc, r) => {
                                            acc[r.reaction] = (acc[r.reaction] || 0) + 1
                                            return acc
                                          }, {})
                                        ).map(([reaction, count]) => (
                                          <span key={reaction} className="text-xs bg-white/20 px-2 py-0.5 rounded-full">
                                            {reaction} {count > 1 && count}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div
                                    className={styles.bubble} data-mine={isMine}
                                  >
                                    {/* Reply Preview */}
                                    {msg.replyTo && (
                                      <div className={`mb-2 pb-2 border-l-2 pl-2 ${isMine ? 'border-white/50' : 'border-gray-300'}`}>
                                        <p className="text-xs opacity-75 font-semibold">{msg.replyTo.sender?.firstName || 'User'}</p>
                                        <p className="text-xs opacity-75 truncate">{msg.replyTo.content || 'File'}</p>
                                      </div>
                                    )}

                                    {!isMine && selectedChat.isGroup && <p className="text-xs font-semibold mb-1 opacity-90">{msg.sender?.firstName} {msg.sender?.lastName}</p>}
                                    <p className="text-[15px] leading-relaxed mb-1">{msg.content}</p>
                                    <p className="text-xs opacity-75">{formatMessageTime(msg.createdAt)}</p>

                                    {/* Reactions */}
                                    {msg.reactions && msg.reactions.length > 0 && (
                                      <div className="flex gap-1 mt-2 flex-wrap">
                                        {Object.entries(
                                          msg.reactions.reduce((acc, r) => {
                                            acc[r.reaction] = (acc[r.reaction] || 0) + 1
                                            return acc
                                          }, {})
                                        ).map(([reaction, count]) => (
                                          <span key={reaction} className="text-xs bg-white/20 px-2 py-0.5 rounded-full">
                                            {reaction} {count > 1 && count}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* Reaction Picker */}
                                {showReactionPicker === msg._id && (
                                  <div
                                    className={`fixed z-[200] ${isMine ? 'right-4' : 'left-4'}`}
                                    style={{
                                      bottom: '140px',
                                      maxWidth: 'calc(100vw - 2rem)'
                                    }}
                                  >
                                    <Surface className="talio-popup-panel bg-white rounded-2xl shadow-2xl px-4 py-3 flex gap-3 border border-gray-200 items-center">
                                      {reactions.map(reaction => (
                                        <NativeButton
                                          key={reaction}
                                          onClick={() => handleReaction(msg._id, reaction)}
                                          className="text-2xl hover:scale-125 transition-transform active:scale-110"
                                        >
                                          {reaction}
                                        </NativeButton>
                                      ))}
                                      <div className="w-px h-6 bg-gray-200"></div>
                                      <NativeButton
                                        onClick={() => handleDeleteMessage(msg._id)}
                                        className="text-red-500 hover:scale-125 transition-transform text-xl active:scale-110"
                                        title="Delete message"
                                      >
                                        🗑️
                                      </NativeButton>
                                    </Surface>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                    })
                  )}

                  {/* Typing Indicator */}
                  {Object.keys(typingUsers).length > 0 && (
                    <div className="flex justify-start mb-3">
                      <div className="flex items-start gap-2.5">
                        <div
                          className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                          style={{
                            background: `linear-gradient(135deg, ${themes[currentTheme]?.primary?.[600] || '#2563EB'} 0%, ${themes[currentTheme]?.primary?.[500] || '#3B82F6'} 100%)`
                          }}
                        >
                          {selectedChat.isGroup ? <FaUser className="text-white text-sm" /> : <ProfileAvatar person={getOtherParticipant(selectedChat)} />}
                        </div>
                        <Surface className="px-4 py-3 rounded-2xl bg-white text-gray-900 rounded-bl-md shadow-sm border border-gray-100">
                          <p className="text-xs text-gray-500 mb-1">
                            {Object.values(typingUsers).join(', ')} {Object.keys(typingUsers).length === 1 ? 'is' : 'are'} typing...
                          </p>
                          <div className="flex gap-1">
                            <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
                            <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
                            <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
                          </div>
                        </Surface>
                      </div>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>

                {/* Reaction Picker Backdrop */}
                {showReactionPicker && (
                  <div
                    className="fixed inset-0 bg-black/20 talio-popup-backdrop z-[199]"
                    onClick={() => setShowReactionPicker(null)}
                  />
                )}

                {/* Scroll to Bottom Button */}
                {showScrollButton && (
                  <NativeButton
                    onClick={() => scrollToBottom('smooth')}
                    className="fixed bottom-[180px] right-6 md:absolute md:bottom-24 md:right-8 w-12 h-12 rounded-full shadow-lg flex items-center justify-center z-50 transition-all hover:scale-110"
                    style={{
                      background: `linear-gradient(135deg, ${themes[currentTheme]?.primary?.[600] || '#2563EB'} 0%, ${themes[currentTheme]?.primary?.[500] || '#3B82F6'} 100%)`
                    }}
                    title="Scroll to latest message"
                  >
                    <FaArrowDown className="text-white text-lg" />
                  </NativeButton>
                )}

                {/* Message Input - Sleek minimal design */}
                <div className={`${styles.composer} bg-white border-t border-gray-100 flex-shrink-0`}>
                  {/* Reply Preview */}
                  {replyingTo && (
                    <div className="mb-2 bg-gray-50 rounded-lg p-[10px] flex items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-gray-600 mb-1">
                          Replying to {replyingTo.sender?.firstName || 'User'}
                        </p>
                        <p className="text-sm text-gray-700 truncate">
                          {replyingTo.content || replyingTo.fileName || 'File'}
                        </p>
                      </div>
                      <NativeButton
                        onClick={() => setReplyingTo(null)}
                        className="text-gray-400 hover:text-gray-600 flex-shrink-0"
                      >
                        <FaTimes className="text-sm" />
                      </NativeButton>
                    </div>
                  )}

                  <div className="flex items-center gap-2 max-w-full">
                    <NativeInput
                      ref={fileInputRef}
                      type="file"
                      onChange={handleFileUpload}
                      className="hidden"
                      accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.ppt,.pptx,.mp4,.mp3,.avi,.mov,.svg,.json,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/zip,application/x-rar-compressed,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/*,video/*,audio/*"
                    />
                    <UploadButton busy={uploadingFile} label="Attach file"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadingFile}
                      className="transition-colors disabled:opacity-50 flex-shrink-0 p-2.5 rounded-full"
                      style={{
                        color: themes[currentTheme]?.primary?.[600] || '#2563EB'
                      }}
                      title="Attach file"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                    </UploadButton>
                    <NativeInput
                      type="text"
                      value={message}
                      onChange={(e) => {
                        if (e.target.value) drafts.current.set(selectedChat._id, e.target.value)
                        else drafts.current.delete(selectedChat._id)
                        setMessage(e.target.value)
                        handleTyping()
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSendMessage()}
                      placeholder="Type a message..."
                      aria-label="Message"
                      className="flex-1 min-w-0 px-4 py-2.5 border-0 rounded-full focus:outline-none text-[15px] bg-gray-50 text-gray-900 placeholder-gray-400"
                    />
                    <NativeButton
                      onClick={handleSendMessage}
                      disabled={sending || !message.trim()}
                      className="transition-all disabled:opacity-30 disabled:cursor-not-allowed flex-shrink-0"
                      style={{
                        color: (sending || !message.trim())
                          ? '#9CA3AF'
                          : themes[currentTheme]?.primary?.[600] || '#2563EB'
                      }}
                      title="Send message"
                    >
                      {sending ? (
                        <svg className="animate-spin w-5 h-5" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                      ) : (
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" className="w-6 h-6" fill="currentColor">
                          <path d="M498.1 5.6c10.1 7 15.4 19.1 13.5 31.2l-64 416c-1.5 9.7-7.4 18.2-16 23s-18.9 5.4-28 1.6L284 427.7l-68.5 74.1c-8.9 9.7-22.9 12.9-35.2 8.1S160 493.3 160 480V392c0-8.5 3.4-16.6 9.4-22.6l208-208c6.2-6.2 6.2-16.4 0-22.6s-16.4-6.2-22.6 0L121.4 340.4l-96.4-40.2c-9.6-4-16.1-12.9-16.9-23.1s4.9-19.8 14.1-24.8l464-256c9.6-5.3 21.5-5.2 31 .5z" />
                        </svg>
                      )}
                    </NativeButton>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-gray-400 ">
                <div className="text-center">
                  <FaComments className="text-6xl mx-auto mb-4 opacity-30" />
                  <p className="text-base text-gray-400">Select a chat to start messaging</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* New Chat Modal */}
      <Modal isOpen={showNewChatModal} onOpenChange={setShowNewChatModal} size="md">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>New Chat</ModalHeader>
              <ModalBody>
                <Input
                  type="text"
                  value={employeeSearchQuery}
                  onChange={(e) => setEmployeeSearchQuery(e.target.value)}
                  placeholder="Search employees..."
                  variant="bordered"
                  classNames={{
                    inputWrapper: "bg-default-50 dark:bg-[#18181b] shadow-none",
                  }}
                  className="mb-4"
                />
                <div className="space-y-2 max-h-96 overflow-y-auto scrollbar-hide">
                  {filteredEmployees.length === 0 ? (
                    <div className="text-center text-default-500 py-8 text-sm">
                      {employeeSearchQuery ? 'No employees found' : 'No employees available'}
                    </div>
                  ) : (
                    <>
                      {filteredEmployees.map((emp) => (
                        <div
                          key={emp._id}
                          onClick={() => handleCreateChat(emp._id)}
                          className="flex items-center gap-3 p-3 rounded-lg hover:bg-default-100 cursor-pointer"
                        >
                          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center overflow-hidden">
                            <ProfileAvatar person={emp} />
                          </div>
                          <div>
                            <p className="font-semibold text-default-800 text-sm">{emp.firstName} {emp.lastName}</p>
                            <p className="text-xs text-default-500">{emp.designation?.title || 'Employee'}</p>
                          </div>
                        </div>
                      ))}
                      {!employeeSearchQuery && employees.length > 10 && (
                        <div className="text-center text-xs text-default-500 py-2 border-t border-default-200">
                          Showing 10 of {employees.length} employees. Use search to find more.
                        </div>
                      )}
                    </>
                  )}
                </div>
              </ModalBody>
            </>
          )}
        </ModalContent>
      </Modal>

      {/* New Group Modal */}
      <Modal isOpen={showGroupModal} onOpenChange={setShowGroupModal} size="md">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>New Group</ModalHeader>
              <ModalBody>
                <div className="space-y-3 mb-4">
                  <Input
                    type="text"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="Group name..."
                  />
                  <Input
                    type="text"
                    value={employeeSearchQuery}
                    onChange={(e) => setEmployeeSearchQuery(e.target.value)}
                    placeholder="Search employees..."
                    variant="bordered"
                    classNames={{
                      inputWrapper: "bg-default-50 dark:bg-[#18181b] shadow-none",
                    }}
                  />
                </div>
                <div className="space-y-2 mb-4 max-h-96 overflow-y-auto scrollbar-hide">
                  {filteredEmployees.length === 0 ? (
                    <div className="text-center text-default-500 py-8 text-sm">
                      {employeeSearchQuery ? 'No employees found' : 'No employees available'}
                    </div>
                  ) : (
                    <>
                      {filteredEmployees.map((emp) => (
                        <div
                          key={emp._id}
                          onClick={() => {
                            if (selectedEmployees.includes(emp._id)) {
                              setSelectedEmployees(selectedEmployees.filter(id => id !== emp._id))
                            } else {
                              setSelectedEmployees([...selectedEmployees, emp._id])
                            }
                          }}
                          className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer ${selectedEmployees.includes(emp._id) ? 'bg-primary-50 border-2 border-primary-500' : 'hover:bg-default-100'}`}
                        >
                          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center overflow-hidden">
                            <ProfileAvatar person={emp} />
                          </div>
                          <div className="flex-1">
                            <p className="font-semibold text-default-800 text-sm">{emp.firstName} {emp.lastName}</p>
                            <p className="text-xs text-default-500">{emp.designation?.title || 'Employee'}</p>
                          </div>
                          {selectedEmployees.includes(emp._id) && (
                            <div className="w-6 h-6 rounded-full bg-primary-600 flex items-center justify-center">
                              <FaTimes className="text-white text-xs" />
                            </div>
                          )}
                        </div>
                      ))}
                      {!employeeSearchQuery && employees.length > 10 && (
                        <div className="text-center text-xs text-default-500 py-2 border-t border-default-200">
                          Showing 10 of {employees.length} employees. Use search to find more.
                        </div>
                      )}
                    </>
                  )}
                </div>
              </ModalBody>
              <ModalFooter>
                <Button
                  color="success"
                  onPress={handleCreateGroup}
                  isDisabled={!groupName.trim() || selectedEmployees.length === 0}
                  className="w-full"
                >
                  Create Group ({selectedEmployees.length} members)
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>

      {/* Lightbox for images */}
      {lightboxImage && (
        <div
          className="fixed inset-0 bg-black bg-opacity-90 talio-popup-overlay z-[200] flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <NativeButton
            onClick={() => setLightboxImage(null)}
            className="absolute top-4 right-4 text-white hover:text-gray-300 transition-colors z-[201]"
            title="Close"
          >
            <FaTimes className="text-3xl" />
          </NativeButton>
          <div className="relative max-w-7xl max-h-full">
            <img
              src={lightboxImage}
              alt="Full size"
              className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      )}

      {/* Group Members Modal */}
      {showMembersModal && selectedChat?.isGroup && (
        <div className="fixed inset-0 modal-overlay flex items-center justify-center p-4">
          <DialogSurface className="bg-white rounded-[30px] max-w-md w-full max-h-[85dvh] flex flex-col overflow-y-auto shadow-2xl">
            {/* Modal Header */}
            <div
              className="px-5 py-4 flex items-center justify-between border-b border-gray-100"
              style={{
                background: `linear-gradient(135deg, ${themes[currentTheme]?.primary?.[600] || '#2563EB'} 0%, ${themes[currentTheme]?.primary?.[500] || '#3B82F6'} 100%)`
              }}
            >
              <div className="flex items-center gap-3">
                <div>
                  <Heading2 className="text-lg font-bold text-white">{selectedChat.name}</Heading2>
                  <p className="text-white/80 text-xs">{selectedChat.participants?.length || 0} members</p>
                </div>
              </div>
              <NativeButton
                onClick={() => setShowMembersModal(false)}
                className="p-2 text-white/80 hover:text-white hover:bg-white/10 rounded-full transition-colors"
              >
                <FaTimes className="text-lg" />
              </NativeButton>
            </div>

            {/* Search Bar */}
            <div className="px-4 pt-3 pb-2">
              <div className="input-with-icon">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" className="input-icon" fill="#9CA3AF">
                  <path d="M416 208c0 45.9-14.9 88.3-40 122.7L502.6 457.4c12.5 12.5 12.5 32.8 0 45.3s-32.8 12.5-45.3 0L330.7 376c-34.4 25.2-76.8 40-122.7 40C93.1 416 0 322.9 0 208S93.1 0 208 0S416 93.1 416 208zM208 352a144 144 0 1 0 0-288 144 144 0 1 0 0 288z" />
                </svg>
                <NativeInput
                  type="text"
                  value={memberSearchQuery}
                  onChange={(e) => setMemberSearchQuery(e.target.value)}
                  placeholder="Search members..."
                  className="input input-search text-sm"
                />
              </div>
            </div>

            {/* Members List */}
            <div className="px-4 pb-4 overflow-y-auto max-h-[50vh] space-y-2">
              {selectedChat.participants?.filter((member) => {
                if (!memberSearchQuery.trim()) return true
                const fullName = `${member.firstName || ''} ${member.lastName || ''}`.toLowerCase()
                const code = (member.employeeCode || '').toLowerCase()
                const query = memberSearchQuery.toLowerCase()
                return fullName.includes(query) || code.includes(query)
              }).map((member) => {
                const isAdmin = selectedChat.admin?._id === member._id || selectedChat.admin === member._id
                const isCurrentUser = member._id === currentUserId

                return (
                  <div
                    key={member._id}
                    className={`flex items-center gap-3 p-3 rounded-xl transition-colors ${isCurrentUser ? 'bg-blue-50' : 'hover:bg-gray-50'
                      }`}
                  >
                    <MemberAvatar
                      member={member}
                      className="h-11 w-11"
                      textClassName="text-sm"
                      background={`linear-gradient(135deg, ${themes[currentTheme]?.primary?.[600] || '#2563EB'} 0%, ${themes[currentTheme]?.primary?.[500] || '#3B82F6'} 100%)`}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-gray-900 text-sm truncate">
                          {member.firstName} {member.lastName}
                        </p>
                        {isCurrentUser && (
                          <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-medium">
                            You
                          </span>
                        )}
                        {isAdmin && (
                          <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-medium">
                            Admin
                          </span>
                        )}
                      </div>
                      {member.employeeCode && (
                        <p className="text-xs text-gray-500 truncate">{member.employeeCode}</p>
                      )}
                    </div>
                    {/* Send Message Button - Only for other members */}
                    {!isCurrentUser && (
                      <NativeButton
                        onClick={async () => {
                          // Start or open direct chat with this member
                          await handleStartChat(member._id)
                          setShowMembersModal(false)
                          setMemberSearchQuery('')
                        }}
                        className="flex-shrink-0 transition-colors hover:opacity-70"
                        style={{ color: themes[currentTheme]?.primary?.[600] || '#2563EB' }}
                        title={`Message ${member.firstName}`}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" className="w-5 h-5" fill="currentColor">
                          <path d="M498.1 5.6c10.1 7 15.4 19.1 13.5 31.2l-64 416c-1.5 9.7-7.4 18.2-16 23s-18.9 5.4-28 1.6L284 427.7l-68.5 74.1c-8.9 9.7-22.9 12.9-35.2 8.1S160 493.3 160 480V392c0-8.5 3.4-16.6 9.4-22.6l208-208c6.2-6.2 6.2-16.4 0-22.6s-16.4-6.2-22.6 0L121.4 340.4l-96.4-40.2c-9.6-4-16.1-12.9-16.9-23.1s4.9-19.8 14.1-24.8l464-256c9.6-5.3 21.5-5.2 31 .5z" />
                        </svg>
                      </NativeButton>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-3 border-t border-gray-100 bg-gray-50 space-y-2">
              {isGroupAdmin(selectedChat) && (
                <NativeButton
                  onClick={() => { setShowMembersModal(false); setSelectedAddMembers([]); setAddMemberSearchQuery(''); setShowAddMembersModal(true) }}
                  className="w-full py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl font-medium text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <FaUserPlus className="text-sm" /> Add Members
                </NativeButton>
              )}
              {isGroupAdmin(selectedChat) && (
                <NativeButton onClick={handleDeleteGroup} disabled={deletingGroup}
                  className="w-full py-2.5 text-red-500 text-sm font-medium">
                  {deletingGroup ? 'Deleting…' : 'Delete group'}
                </NativeButton>
              )}
              {!isGroupAdmin(selectedChat) && (
                <p className="text-center text-xs text-gray-500">
                  Only {getGroupAdminName(selectedChat)} can add members to this group
                </p>
              )}
              <NativeButton
                onClick={() => {
                  setShowMembersModal(false)
                  setMemberSearchQuery('')
                }}
                className="w-full py-2.5 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-medium text-sm transition-colors"
              >
                Close
              </NativeButton>
            </div>
          </DialogSurface>
        </div>
      )}

      {/* Add Members Modal */}
      {showAddMembersModal && selectedChat?.isGroup && (
        <div className="fixed inset-0 modal-overlay flex items-center justify-center p-4 z-[210]">
          <DialogSurface className="bg-white rounded-[30px] max-w-md w-full max-h-[80vh] overflow-hidden shadow-2xl">
            <div
              className="px-5 py-4 flex items-center justify-between border-b border-gray-100"
              style={{
                background: `linear-gradient(135deg, ${themes[currentTheme]?.primary?.[600] || '#2563EB'} 0%, ${themes[currentTheme]?.primary?.[500] || '#3B82F6'} 100%)`
              }}
            >
              <div className="flex items-center gap-3">
                <div>
                  <Heading2 className="text-lg font-bold text-white">Add Members</Heading2>
                  <p className="text-white/80 text-xs">{selectedChat.name}</p>
                </div>
              </div>
              <NativeButton onClick={() => setShowAddMembersModal(false)} disabled={addingMembers} className="p-2 text-white/80 hover:text-white hover:bg-white/10 rounded-full transition-colors">
                <FaTimes className="text-lg" />
              </NativeButton>
            </div>

            <div className="px-4 pt-3 pb-2">
              <div className="input-with-icon">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" className="input-icon" fill="#9CA3AF">
                  <path d="M416 208c0 45.9-14.9 88.3-40 122.7L502.6 457.4c12.5 12.5 12.5 32.8 0 45.3s-32.8 12.5-45.3 0L330.7 376c-34.4 25.2-76.8 40-122.7 40C93.1 416 0 322.9 0 208S93.1 0 208 0S416 93.1 416 208zM208 352a144 144 0 1 0 0-288 144 144 0 1 0 0 288z" />
                </svg>
                <NativeInput
                  type="text"
                  value={addMemberSearchQuery}
                  onChange={(e) => setAddMemberSearchQuery(e.target.value)}
                  placeholder="Search employees to add..."
                  className="input input-search text-sm"
                />
              </div>
            </div>

            <div className="px-4 pb-4 overflow-y-auto max-h-[45vh] space-y-2">
              {(() => {
                const existingIds = new Set((selectedChat.participants || []).map(p => p._id))
                const candidates = (addMemberSearchQuery.trim()
                  ? employees.filter(emp =>
                    `${emp.firstName} ${emp.lastName}`.toLowerCase().includes(addMemberSearchQuery.toLowerCase()) ||
                    emp.email?.toLowerCase().includes(addMemberSearchQuery.toLowerCase()) ||
                    emp.employeeCode?.toLowerCase().includes(addMemberSearchQuery.toLowerCase()))
                  : employees
                ).filter(emp => !existingIds.has(emp._id)).slice(0, 50)

                if (candidates.length === 0) {
                  return <div className="text-center text-gray-400 py-8 text-sm">No employees to add.</div>
                }

                return candidates.map((emp) => {
                  const isSelected = selectedAddMembers.includes(emp._id)
                  return (
                    <div
                      key={emp._id}
                      onClick={() => {
                        if (isSelected) setSelectedAddMembers(selectedAddMembers.filter(id => id !== emp._id))
                        else setSelectedAddMembers([...selectedAddMembers, emp._id])
                      }}
                      className={`flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-colors ${isSelected ? 'bg-primary-50 border-2 border-primary-500' : 'hover:bg-gray-50 border-2 border-transparent'}`}
                    >
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center overflow-hidden flex-shrink-0">
                        <ProfileAvatar person={emp} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-gray-900 text-sm truncate">{emp.firstName} {emp.lastName}</p>
                        {emp.employeeCode && <p className="text-xs text-gray-500 truncate">{emp.employeeCode}</p>}
                      </div>
                      {isSelected && (
                        <div className="w-6 h-6 rounded-full bg-primary-600 flex items-center justify-center flex-shrink-0">
                          <FaTimes className="text-white text-xs" />
                        </div>
                      )}
                    </div>
                  )
                })
              })()}
            </div>

            <div className="px-4 py-3 border-t border-gray-100 bg-gray-50 space-y-2">
              <NativeButton
                onClick={handleAddMembers}
                disabled={addingMembers || selectedAddMembers.length === 0}
                className="w-full py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl font-medium text-sm transition-colors disabled:opacity-50"
              >
                {addingMembers ? 'Adding...' : `Add ${selectedAddMembers.length > 0 ? `(${selectedAddMembers.length})` : 'Members'}`}
              </NativeButton>
              <NativeButton
                onClick={() => { setShowAddMembersModal(false); setSelectedAddMembers([]); setAddMemberSearchQuery('') }}
                disabled={addingMembers}
                className="w-full py-2.5 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-medium text-sm transition-colors"
              >
                Cancel
              </NativeButton>
            </div>
          </DialogSurface>
        </div>
      )}
    </div>
  )
}
