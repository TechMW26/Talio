'use client'

import { useEffect, useRef } from 'react'
import { NativeButton } from '@/components/ui/fernly/native'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import styles from './SectionPicker.module.css'

// Reuse the page's desktop navigation when it has one.
export default function SectionPicker({ children, ...props }) {
  const viewport = useDashboardViewport()
  if (viewport !== 'phone' && viewport !== 'tablet') return children ?? null
  return <SectionTabs {...props} />
}

export function SectionTabs({ label, options, value, onChange, idPrefix, manual = false, tabListRef }) {
  const selected = useRef(null)
  const active = options.findIndex(option => option.id === value)

  useEffect(() => {
    // Move only this rail, never the whole document, on deep links or rotation.
    const button = selected.current
    if (!button) return
    const rail = button.parentElement
    function reveal() {
      const bounds = rail.getBoundingClientRect()
      const tab = button.getBoundingClientRect()
      if (tab.left < bounds.left) rail.scrollLeft += tab.left - bounds.left
      else if (tab.right > bounds.right) rail.scrollLeft += tab.right - bounds.right
    }
    reveal()
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [value, active, options.length])

  function navigate(event, index) {
    const count = options.length
    const next = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index + count - 1) % count,
      Home: 0, End: count - 1,
    }[event.key]
    if (typeof next !== 'number') return
    event.preventDefault()
    event.currentTarget.parentElement.children[next].focus()
    // Expensive analyses should only start on click, Enter or Space.
    if (!manual) onChange(options[next].id)
  }

  if (!options.length) return null
  return (
    <div ref={tabListRef} role="tablist" aria-label={label} className={styles.rail}>
      {options.map(({ id, label: title, count }, index) => (
        <NativeButton key={id} data-section={id} type="button" role="tab" preserveNativeStyle
          ref={index === active ? selected : null}
          id={idPrefix && `${idPrefix}-tab-${id}`}
          aria-controls={idPrefix && `${idPrefix}-panel-${id}`}
          aria-selected={index === active} tabIndex={index === Math.max(0, active) ? 0 : -1}
          onClick={() => onChange(id)} onKeyDown={event => navigate(event, index)}>
          {title}{count != null && <span className={styles.count}>{count}</span>}
        </NativeButton>
      ))}
    </div>
  )
}
