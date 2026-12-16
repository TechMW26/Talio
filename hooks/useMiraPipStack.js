'use client'

import { useCallback } from 'react'

// Only a visible floating face reserves space above itself for a meeting.
// Watch its own placeholder for native-window moves, not every DOM insertion
// in Talio. React 19 calls the ref cleanup when the compact view disappears.
export default function useMiraPipStack() {
  return useCallback(content => {
    const panel = content?.closest('.mira-workspace')
    if (!panel) return
    const root = document.documentElement.style
    const placeholder = panel.closest('[data-native-pip-surface]')?.parentElement
    const update = () => {
      const height = panel.ownerDocument === document ? panel.offsetHeight + 12 : 0
      root.setProperty('--mira-pip-stack-height', `${height}px`)
    }
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    const moves = placeholder ? new MutationObserver(update) : null
    resize?.observe(panel)
    moves?.observe(placeholder, { childList: true })
    update()
    return () => {
      resize?.disconnect()
      moves?.disconnect()
      root.removeProperty('--mira-pip-stack-height')
    }
  }, [])
}
