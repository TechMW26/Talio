'use client'

import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { useState, useEffect, useRef, useCallback } from 'react'
import { FiArrowLeft, FiCheck, FiEdit, FiUsers, FiX } from 'react-icons/fi'
import ConversationList, { ChatSearch, otherParticipant, withLatestMessage } from './ConversationList'
import styles from './ChatPopup.module.css'
import { useChatWidget } from '@/contexts/ChatWidgetContext'
import { useSocket } from '@/contexts/SocketContext'
import { useUnreadMessages } from '@/contexts/UnreadMessagesContext'
import toast from '@/utils/toast'
import useEmployeeDirectorySearch from '@/hooks/useEmployeeDirectorySearch'
import { normalizePresenceUpdates } from '@/lib/chatPresence'

export default function FloatingChatWidget() {
  const {
    isWidgetOpen,
    closeWidget,
    openChat,
    focusedChatId,
    widgetPosition,
    updateWidgetPosition,
    triggerSource,
    sidebarCollapsed
  } = useChatWidget()
  const { unreadChats } = useUnreadMessages()
  const { isConnected, requestPresence, onPresenceStatus, onPresenceUpdate, onNewMessage } = useSocket()
  const [loadError, setLoadError] = useState(false)
  const [starting, setStarting] = useState(false)
  const [chats, setChats] = useState([])
  const [loading, setLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [showNewChat, setShowNewChat] = useState(false)
  const [showNewGroup, setShowNewGroup] = useState(false)
  const [selectedEmployees, setSelectedEmployees] = useState([])
  const [groupName, setGroupName] = useState('')
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [composeError, setComposeError] = useState('')
  const [currentEmployeeId, setCurrentEmployeeId] = useState(null)
  const [presenceByEmployee, setPresenceByEmployee] = useState({})
  const { employees, isLoading: loadingEmployees, error: directoryError, mutate: retryPeople } = useEmployeeDirectorySearch({
    enabled: isWidgetOpen && (showNewChat || showNewGroup),
    query: searchQuery,
    limit: 100,
    includeAdmins: true,
  })
  
  const widgetRef = useRef(null)
  const isDragging = useRef(false)
  const dragOffset = useRef({ x: 0, y: 0 })

  const fetchChats = useCallback(async (signal) => {
    setLoading(true)
    setLoadError(false)
    try {
      const token = localStorage.getItem('token')
      const response = await fetch('/api/chat', { signal, headers: { Authorization: `Bearer ${token}` } })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error('Chat list unavailable')
      if (signal?.aborted) return
      setChats(data.data || [])
      if (data.currentUserId) setCurrentEmployeeId(data.currentUserId)
    } catch {
      if (!signal?.aborted) setLoadError(true)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isWidgetOpen) return
    const controller = new AbortController()
    fetchChats(controller.signal)
    return () => controller.abort()
  }, [isWidgetOpen, fetchChats])

  useEffect(() => {
    if (!isWidgetOpen) return
    return onNewMessage?.(({ chatId, message }) => {
      setChats(prev => withLatestMessage(prev, chatId, message))
    })
  }, [isWidgetOpen, onNewMessage])

  const startNewChat = async (employeeId) => {
    if (starting) return
    setStarting(true)
    try {
      setComposeError('')
      const token = localStorage.getItem('token')
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          participants: [employeeId],
          isGroup: false
        })
      })
      const data = await response.json().catch(() => null)
      if (response.ok && data?.success) {
        openChat(data.data)
        setShowNewChat(false)
        setSearchQuery('')
        fetchChats()
      } else {
        setComposeError(data?.message || 'Unable to start this conversation')
      }
    } catch (error) {
      console.error('Error creating chat:', error)
      setComposeError('Unable to start this conversation')
    } finally {
      setStarting(false)
    }
  }

  const openComposer = (mode) => {
    setShowNewChat(mode === 'direct')
    setShowNewGroup(mode === 'group')
    setSearchQuery('')
    setComposeError('')
    if (mode === 'group') {
      setSelectedEmployees([])
      setGroupName('')
    }
  }

  const closeComposer = () => {
    setShowNewChat(false)
    setShowNewGroup(false)
    setSelectedEmployees([])
    setGroupName('')
    setSearchQuery('')
    setComposeError('')
  }

  const toggleGroupMember = (employeeId) => {
    setSelectedEmployees((current) => current.includes(employeeId)
      ? current.filter((id) => id !== employeeId)
      : [...current, employeeId])
  }

  const createGroup = async () => {
    const name = groupName.trim()
    if (!name || selectedEmployees.length === 0 || creatingGroup) return

    try {
      setCreatingGroup(true)
      setComposeError('')
      const token = localStorage.getItem('token')
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          isGroup: true,
          participants: selectedEmployees,
          name,
        })
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.success) {
        throw new Error(data?.message || 'Unable to create the group')
      }

      openChat(data.data)
      closeComposer()
      await fetchChats()
      toast.success('Group created')
    } catch (error) {
      console.error('Error creating group:', error)
      setComposeError(error.message || 'Unable to create the group')
    } finally {
      setCreatingGroup(false)
    }
  }

  // Dragging handlers
  const handleMouseDown = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return
    isDragging.current = true
    const rect = widgetRef.current?.getBoundingClientRect()
    if (rect) {
      dragOffset.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      }
    }
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
  }

  const handleMouseMove = useCallback((e) => {
    if (!isDragging.current) return
    const rect = widgetRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = Math.max(8, Math.min(e.clientX - dragOffset.current.x, window.innerWidth - rect.width - 8))
    const y = Math.max(8, Math.min(e.clientY - dragOffset.current.y, window.innerHeight - rect.height - 8))
    updateWidgetPosition(x, y)
  }, [updateWidgetPosition])

  const handleMouseUp = useCallback(() => {
    isDragging.current = false
    document.removeEventListener('mousemove', handleMouseMove)
    document.removeEventListener('mouseup', handleMouseUp)
  }, [handleMouseMove])

  useEffect(() => () => handleMouseUp(), [handleMouseUp])

  const getOtherParticipantId = chat => {
    const person = otherParticipant(chat, currentEmployeeId)
    return person?._id || person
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

  useEffect(() => {
    if (!isWidgetOpen || !isConnected || chats.length === 0) return
    const employeeIds = chats
      .filter(chat => !chat.isGroup)
      .map(chat => getOtherParticipantId(chat))
      .filter(Boolean)
    if (employeeIds.length > 0) {
      requestPresence?.(Array.from(new Set(employeeIds)))
    }
  }, [isWidgetOpen, isConnected, chats, currentEmployeeId, requestPresence])

  // Filter employees by search
  const filteredEmployees = employees.filter(emp => {
    const searchableText = [
      emp.firstName,
      emp.lastName,
      emp.email,
      emp.employeeCode,
      emp.designation?.title,
      emp.department?.name,
    ].filter(Boolean).join(' ').toLowerCase()
    return searchableText.includes(searchQuery.trim().toLowerCase())
  })

  if (!isWidgetOpen) return null

  const composing = showNewChat || showNewGroup
  const position = widgetPosition.x !== null && widgetPosition.y !== null
    ? { left: `clamp(8px, ${widgetPosition.x}px, 100vw - 348px)`, top: `clamp(8px, ${widgetPosition.y}px, 100dvh - 488px)` }
    : triggerSource === 'sidebar'
      ? { left: sidebarCollapsed ? 88 : 288, bottom: 24 }
      : { right: 88, bottom: 'min(88px, 10dvh)' }

  return (
    <section ref={widgetRef} data-mira-chat-open="true" aria-label="Messages"
      className={`talio-chat-widget talio-popup-panel fixed overflow-hidden z-[9999] flex flex-col ${styles.panel}`}
      style={position}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        if (composing) closeComposer()
        else closeWidget()
      }}>
      <div className={styles.bar} onMouseDown={handleMouseDown}>
        {composing && <button aria-label="Back to messages" title="Back" onClick={closeComposer}><FiArrowLeft /></button>}
        <strong>{showNewGroup ? 'New group' : showNewChat ? 'New chat' : 'Messages'}</strong>
        {!composing && <>
          <button title="New chat" aria-label="New chat" onClick={() => openComposer('direct')}><FiEdit /></button>
          <button title="New group" aria-label="New group" onClick={() => openComposer('group')}><FiUsers /></button>
        </>}
        <button title="Close" aria-label="Close messages" onClick={closeWidget}><FiX /></button>
      </div>
      {!composing ? (
        <ConversationList chats={chats} employeeId={currentEmployeeId} unread={unreadChats}
          presence={presenceByEmployee} selectedId={focusedChatId}
          loading={loading} error={loadError} retry={() => fetchChats()}
          onSelect={openChat} onNew={() => openComposer('direct')} />
      ) : (
        <>
          <div className={styles.fields}>
            {showNewGroup && <input aria-label="Group name" placeholder="Group name" maxLength={80}
              value={groupName} onChange={event => setGroupName(event.target.value)} />}
            <ChatSearch value={searchQuery} onChange={setSearchQuery} label="Search people" />
            {composeError && <span role="alert">{composeError}</span>}
          </div>
          <div className={styles.people}>
            {loadingEmployees ? <p role="status">Loading people…</p>
              : directoryError ? <button onClick={() => retryPeople()}>Retry loading people</button>
              : !filteredEmployees.length ? <p>No people found</p>
              : filteredEmployees.map(emp => (
                <button key={emp._id} disabled={starting || creatingGroup}
                  onClick={() => showNewGroup ? toggleGroupMember(emp._id) : startNewChat(emp._id)}
                  aria-pressed={showNewGroup ? selectedEmployees.includes(emp._id) : undefined}>
                  <ProfileAvatar person={emp} size={38} />
                  <span><strong>{emp.firstName} {emp.lastName}</strong>
                    <small>{emp.designation?.title || emp.department?.name || emp.email}</small>
                  </span>
                  {showNewGroup && selectedEmployees.includes(emp._id) && <FiCheck />}
                </button>
              ))}
          </div>
          {showNewGroup && <div className={styles.create}>
            <span>{selectedEmployees.length} selected</span>
            <button onClick={createGroup} disabled={!groupName.trim() || !selectedEmployees.length || creatingGroup}>
              {creatingGroup ? 'Creating…' : 'Create group'}
            </button>
          </div>}
        </>
      )}
    </section>
  )
}
