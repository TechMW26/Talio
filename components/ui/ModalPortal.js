'use client'

import { useLayoutEffect } from 'react'
import Portal from './Portal'

let locks = 0
let previousOverflow

function ModalLayer({ children }) {
  useLayoutEffect(() => {
    const style = document.body.style
    if (locks++ === 0) {
      previousOverflow = style.overflow
      style.overflow = 'hidden'
    }
    return () => {
      if (--locks === 0) style.overflow = previousOverflow
    }
  }, [])
  return <div data-talio-popup-portal style={{ position: 'relative', zIndex: 99999 }}>{children}</div>
}

/**
 * ModalPortal - A wrapper component that renders children in a portal
 * This ensures modals appear above header/sidebar regardless of DOM hierarchy
 * 
 * Usage:
 * <ModalPortal isOpen={showModal}>
 *   <div className="modal-overlay" onClick={handleBackdropClick}>
 *     <div className="modal-backdrop" />
 *     <div className="modal-container modal-lg">
 *       ... modal content ...
 *     </div>
 *   </div>
 * </ModalPortal>
 */
export default function ModalPortal({ isOpen, show, children }) {
  if (!(isOpen ?? show)) return null
  return <Portal><ModalLayer>{children}</ModalLayer></Portal>
}
