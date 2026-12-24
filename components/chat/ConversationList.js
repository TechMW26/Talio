'use client'
import { getDateKeyInTimezone, shiftDateKey } from '@/lib/timezone'
import { useCompanyTimezone } from '@/contexts/CompanyTimezoneContext'

import { useRef, useState } from 'react'
import { FiSearch, FiUsers, FiX } from 'react-icons/fi'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import styles from './ConversationList.module.css'

export function otherParticipant(chat, employeeId) {
  if (!chat || chat.isGroup) return null
  return chat.participants?.find(person => person && String(person._id ?? person) !== String(employeeId))
}

export function conversationName(chat, employeeId) {
  if (chat.isGroup) return chat.name || 'Group chat'
  const person = otherParticipant(chat, employeeId)
  return [person?.firstName, person?.lastName].filter(Boolean).join(' ') || person?.email || 'Unknown user'
}

function preview(chat) {
  const last = chat.lastMessage || chat.messages?.at(-1)
  return (typeof last === 'string' ? last : last?.content || last?.fileName || (last?.fileUrl && 'Attachment')) || ''
}

export function withLatestMessage(chats, chatId, message) {
  const chat = chats.find(item => item._id === chatId)
  if (!chat || !message) return chats
  return [
    { ...chat, lastMessage: message.content || message.fileName || 'Attachment', lastMessageAt: message.createdAt },
    ...chats.filter(item => item !== chat),
  ]
}

function timestamp(value, timeZone) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const today = getDateKeyInTimezone(new Date(), timeZone)
  const key = getDateKeyInTimezone(date, timeZone)
  if (key === today) return date.toLocaleTimeString([], { timeZone, hour: '2-digit', minute: '2-digit' })
  if (key === shiftDateKey(today, -1)) return 'Yesterday'
  return date.toLocaleDateString([], { timeZone, day: 'numeric', month: 'short' })
}

export function ChatSearch({ value, onChange, label = 'Search conversations' }) {
  const input = useRef(null)
  return (
    <div className={styles.search}>
      <FiSearch aria-hidden />
      <input ref={input} aria-label={label} placeholder={label} value={value}
        onChange={event => onChange(event.target.value)} />
      {value && <button type="button" aria-label="Clear search" onClick={() => { onChange(''); input.current?.focus() }}><FiX /></button>}
    </div>
  )
}

export default function ConversationList({ chats, employeeId, unread = {}, presence, selectedId, onSelect, loading, error, retry, onNew }) {
  const companyZone = useCompanyTimezone()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All')
  const search = query.trim().toLowerCase()
  const matches = chats.filter(chat => {
    if (filter === 'Groups' && !chat.isGroup) return false
    if (filter === 'Unread' && !unread[chat._id]) return false
    return !search || conversationName(chat, employeeId).toLowerCase().includes(search) ||
      preview(chat).toLowerCase().includes(search)
  })

  return (
    <>
      <div className={styles.tools}>
        <ChatSearch value={query} onChange={setQuery} />
        <div className={styles.filters} role="group" aria-label="Filter conversations">
          {['All', 'Unread', 'Groups'].map(option => (
            <button type="button" key={option} aria-pressed={option === filter} onClick={() => setFilter(option)}>{option}</button>
          ))}
        </div>
      </div>
      <div className={styles.rows} data-chat-rows="" aria-busy={loading}>
        {loading ? <div role="status" className={styles.notice}>Loading conversations…</div>
          : error ? <div role="alert" className={styles.notice}>Couldn’t load conversations.<button onClick={retry}>Try again</button></div>
          : matches.length ? matches.map(chat => {
            const person = otherParticipant(chat, employeeId)
            const count = unread[chat._id] || 0
            return (
              <button type="button" key={chat._id} className={styles.row} onClick={() => onSelect(chat)}
                aria-current={selectedId === chat._id || undefined} data-unread={count > 0}>
                <span className={styles.avatar}>
                  {chat.isGroup ? <FiUsers aria-hidden /> : <ProfileAvatar person={person} size={42} />}
                  {presence?.[person?._id]?.isOnline && <span className={styles.online} role="img" aria-label="Online" />}
                </span>
                <span className={styles.detail}>
                  <span><strong dir="auto">{conversationName(chat, employeeId)}</strong><time>{timestamp(chat.lastMessageAt, companyZone)}</time></span>
                  <span><span dir="auto">{preview(chat) || 'No messages yet'}</span>
                    {count > 0 && <b aria-label={count + ' unread'}>{count > 99 ? '99+' : count}</b>}
                  </span>
                </span>
              </button>
            )
          }) : (
            <div className={styles.notice} role="status">
              {search ? 'No matching conversations' : filter === 'Unread' ? 'You’re all caught up' : filter === 'Groups' ? 'No groups yet' : 'No conversations yet'}
              {search || filter !== 'All'
                ? <button onClick={() => { setQuery(''); setFilter('All') }}>Show all chats</button>
                : <button onClick={onNew}>Start a chat</button>}
            </div>
          )}
      </div>
    </>
  )
}
