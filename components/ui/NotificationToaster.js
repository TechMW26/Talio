'use client'

import { createContext, useCallback, useContext, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useToaster, ToastBar, resolveValue, toast } from 'react-hot-toast'
import { FaTimes } from 'react-icons/fa'
import SourceStack, { groupToasts } from './SourceStack'

const ToastViewport = createContext(undefined)

// Share one bounded column without taking chat and approval cards out of their
// React providers. A standalone provider can still render without the app shell.
export function ToastRegion({ children, actions = false }) {
  const viewport = useContext(ToastViewport)
  if (viewport === undefined) return children
  return viewport && createPortal(
    <div className={actions ? 'toast-region toast-region--actions' : 'toast-region'}>{children}</div>,
    viewport
  )
}

function Feedback({ item }) {
  if (item.type === 'custom') return resolveValue(item.message, item)
  return <ToastBar toast={item} style={{ animation: 'var(--talio-popup-motion)', opacity: 1 }}>
    {({ icon, message }) => <>
      {icon}{message}
      <button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => toast.dismiss(item.id)}><FaTimes className="h-4 w-4" /></button>
    </>}
  </ToastBar>
}

function FeedbackStacks() {
  const { toasts, handlers } = useToaster({
    className: 'talio-feedback-toast',
    style: { fontSize: '14px', padding: '14px 18px', maxWidth: '420px' },
  })
  // react-hot-toast has one pause clock for the whole store, not per card.
  const reading = useRef(new Set())
  const current = useRef(handlers)
  current.current = handlers
  const pause = useCallback(id => {
    if (!reading.current.size) current.current.startPause()
    reading.current.add(id)
    return () => {
      reading.current.delete(id)
      if (!reading.current.size) current.current.endPause()
    }
  }, [])

  return groupToasts(toasts.filter(item => item.visible), item => item.position || 'top-right').map(([position, items]) =>
    <div key={position} className="toast-region" data-position={position}>
      {groupToasts(items, item => item.notificationType || item.type).map(([type, group]) =>
        <SourceStack key={type} type={type} items={group} onPause={pause}
          onClear={() => group.forEach(item => toast.dismiss(item.id))}>
          {item => <Feedback item={item} />}
        </SourceStack>
      )}
    </div>
  )
}

export default function NotificationToaster({ children }) {
  const [viewport, setViewport] = useState(null)
  return <ToastViewport.Provider value={viewport}>
    {children}
    <div className="toast-viewport" ref={setViewport}>
      <FeedbackStacks />
    </div>
  </ToastViewport.Provider>
}
