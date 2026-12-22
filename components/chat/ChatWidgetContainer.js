'use client'

import { useChatWidget } from '@/contexts/ChatWidgetContext'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import FloatingChatWidget from './FloatingChatWidget'
import ChatPopup from './ChatPopup'

export default function ChatWidgetContainer() {
  const { openChats, isAutoMinimized, isWidgetOpen, closeWidget } = useChatWidget()
  const viewport = useDashboardViewport()
  const router = useRouter()
  const compact = viewport && viewport !== 'desktop' && !window.electronAPI

  // Wide touch tablets also have desktop launchers (sidebar, search, Mira).
  useEffect(() => {
    if (!compact || !isWidgetOpen) return
    closeWidget()
    router.push('/dashboard/chat')
  }, [compact, isWidgetOpen, closeWidget, router])

  if (!viewport || compact) return null

  // Calculate visible (non-minimized) index for each chat
  const getVisibleIndex = (chatId) => {
    let visibleIndex = 0
    for (const chat of openChats) {
      if (chat._id === chatId) break
      if (!isAutoMinimized(chat._id)) {
        visibleIndex++
      }
    }
    return visibleIndex
  }

  return (
    <>
      {/* Floating button and chat list */}
      <FloatingChatWidget />
      
      {/* Individual chat popups */}
      {openChats.map((chat, actualIndex) => {
        const visibleIndex = isAutoMinimized(chat._id) ? actualIndex : getVisibleIndex(chat._id)
        return <ChatPopup key={chat._id} chat={chat} index={visibleIndex} />
      })}
    </>
  )
}
