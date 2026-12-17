'use client'

import { useEffect, useRef } from 'react'

const entrances = 'article, section, h1, h2, [data-fernly-element], tbody tr'
const popup = 'dialog, [role="dialog"], [role="alertdialog"], .talio-popup-panel, .talio-popup-overlay, .modal-overlay, .animate-modal-enter'

// Fernly entrance animations only. Cards and controls stay still on hover.
export default function FernlyMotion({ children, className }) {
  const root = useRef(null)
  useEffect(() => {
    const node = root.current
    // Touch scrolling should not start a separate animation for every visible row.
    const reduced = matchMedia('(prefers-reduced-motion: reduce), (max-width: 1023px), (pointer: coarse)')
    if (!node || reduced.matches || !('IntersectionObserver' in window)) return
    const animations = new Set()
    const observed = new WeakSet()
    const observer = new IntersectionObserver(entries => {
      entries.filter(entry => entry.isIntersecting).forEach((entry, index) => {
        observer.unobserve(entry.target)
        if (reduced.matches || !entry.target.animate || entry.target.closest(popup)) return
        const card = entry.target.matches('article, section, [data-fernly-element]')
        const animation = entry.target.animate([
          { opacity: 0, transform: `translateY(${card ? 36 : 12}px) scale(${card ? .985 : 1})` },
          { opacity: 1, transform: 'none' },
        ], { duration: card ? 850 : 550, delay: Math.min(index, 6) * 50, easing: 'cubic-bezier(.22,1,.36,1)' })
        animations.add(animation)
        animation.onfinish = () => animations.delete(animation)
      })
    }, { threshold: .08 })
    const observe = element => {
      if (observed.has(element) || element.closest(popup)) return
      observed.add(element)
      observer.observe(element)
    }
    node.querySelectorAll(entrances).forEach(observe)
    // An inserted menu (or a keystroke inside it) must not rescan all rows
    // on the page or start a staggered animation for every heading and row.
    const mutations = new MutationObserver(records => {
      for (const record of records) for (const added of record.addedNodes) {
        if (added.nodeType !== 1 || !added.isConnected || added.closest(popup)) continue
        if (added.matches(entrances)) observe(added)
        added.querySelectorAll(entrances).forEach(observe)
      }
    })
    mutations.observe(node, { childList: true, subtree: true })
    const stop = () => { animations.forEach(animation => animation.cancel()); animations.clear() }
    reduced.addEventListener('change', stop)
    return () => { stop(); observer.disconnect(); mutations.disconnect(); reduced.removeEventListener('change', stop) }
  }, [])
  return <div ref={root} className={className}>{children}</div>
}
