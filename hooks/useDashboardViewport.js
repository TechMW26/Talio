'use client'

import { useSyncExternalStore } from 'react'

// Match dashboard-layout.css. Wide tablets keep the desktop shell but use
// the same Mira visual as portrait tablets, including after rotation.
const queries = ['(max-width: 767px)', '(max-width: 1023px)', '(pointer: coarse) and (hover: none)']
let media
const listeners = new Set()
const notify = () => listeners.forEach(listener => listener())

function getMedia() {
  return media ??= queries.map(query => window.matchMedia?.(query))
}

function subscribe(listener) {
  if (!listeners.size) getMedia().forEach(query => query?.addEventListener('change', notify))
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      media.forEach(query => query?.removeEventListener('change', notify))
      media = undefined
    }
  }
}

function readViewport() {
  const [phone, compact, touch] = getMedia()
  if (phone?.matches) return 'phone'
  if (compact?.matches) return 'tablet'
  return touch?.matches ? 'wide-tablet' : 'desktop'
}

export default function useDashboardViewport() {
  return useSyncExternalStore(subscribe, readViewport, () => null)
}
