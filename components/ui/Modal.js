'use client'

import { useCallback, useEffect, useId, useRef } from 'react'
import ModalPortal from './ModalPortal'
import { FaTimes } from 'react-icons/fa'

export default function Modal({ 
  isOpen, 
  onClose, 
  title, 
  children, 
  size = 'md', // sm, md, lg, xl, 2xl, 3xl, 4xl, 5xl, full
  showCloseButton = true,
  className = ''
}) {
  const modalRef = useRef(null)
  const titleId = useId()

  // A portal can mount after hydration. Move focus when its actual panel
  // attaches, not on every change to the caller's onClose function.
  const attachPanel = useCallback(panel => {
    if (!panel) return
    modalRef.current = panel
    const previous = document.activeElement
    if (!panel.contains(previous)) panel.focus({ preventScroll: true })
    return () => {
      modalRef.current = null
      if (previous?.isConnected && (panel.contains(document.activeElement) || document.activeElement === document.body)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    if (!isOpen) return
    const handleKey = (e) => {
      if (e.defaultPrevented || (e.key !== 'Escape' && e.key !== 'Tab')) return
      const panel = modalRef.current
      if (!panel || document.querySelector('dialog[open]')) return
      const layers = document.querySelectorAll('[data-talio-popup-portal]')
      if (!layers[layers.length - 1]?.contains(panel)) return
      // Portalled menus and other widgets handle their own keyboard events.
      if (e.target !== document && e.target !== document.body && !panel.contains(e.target)) return
      if (e.key === 'Escape') {
        onClose?.()
        return
      }
      const stops = Array.from(panel.querySelectorAll(
        'a[href], button, input, textarea, select, [tabindex], [contenteditable="true"]'
      )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden], [inert]') &&
        (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true })))
      const first = stops[0] || panel
      const last = stops[stops.length - 1] || panel
      if (!stops.length || document.activeElement === panel || document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [isOpen, onClose])

  // Handle click outside
  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget) {
      onClose?.()
    }
  }

  if (!isOpen) return null

  // Map size prop to modal-* class
  const sizeClass = `modal-${size}`

  const modalContent = (
    <div 
      className="modal-overlay"
      onClick={handleBackdropClick}
    >
      {/* Modal */}
      <div 
        ref={attachPanel}
        tabIndex={-1}
        className={`modal-container ${sizeClass} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
      >
        {/* Header */}
        {(title || showCloseButton) && (
          <div className="modal-header">
            {title && (
              <h3 id={titleId} className="modal-title">
                {title}
              </h3>
            )}
            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                className="modal-close-btn"
                aria-label="Close modal"
              >
                <FaTimes className="w-5 h-5" />
              </button>
            )}
          </div>
        )}
        
        {/* Content */}
        <div className="modal-body">
          {children}
        </div>
      </div>
    </div>
  )

  return <ModalPortal isOpen={isOpen}>{modalContent}</ModalPortal>
}

// Pre-styled modal sections for consistency
export function ModalBody({ children, className = '' }) {
  return (
    <div className={`modal-body ${className}`}>
      {children}
    </div>
  )
}

export function ModalFooter({ children, className = '' }) {
  return (
    <div className={`modal-footer ${className}`}>
      {children}
    </div>
  )
}

// Two column layout for desktop
export function ModalTwoColumn({ left, right, className = '' }) {
  return (
    <div className={`grid grid-cols-1 lg:grid-cols-2 gap-6 ${className}`}>
      <div>{left}</div>
      <div>{right}</div>
    </div>
  )
}
