'use client'

import { useEffect, useRef, useState } from 'react'

// Keep a usable, non-animated orb during shader load, in history, and on
// WebViews where WebGL2 is unavailable or temporarily suspended.
const energy = {
  idle: .65, sleeping: .2, listening: .44, speaking: .58, thinking: .62,
  searching: .72, working: .78, happy: .92, error: .22,
}

export default function MiraStrands({ expression, size, paused, speed }) {
  const host = useRef(null)
  const [visible, setVisible] = useState(false)
  const [renderer, setRenderer] = useState(null)
  const still = size < 32 && ['idle', 'sleeping', 'happy', 'error'].includes(expression)

  useEffect(() => {
    const node = host.current
    if (still || !window.WebGL2RenderingContext) return
    // Intersection alone includes the closed (visibility:hidden) chat panel.
    const panel = node.closest('.mira-workspace')
    let onScreen = !window.IntersectionObserver
    const sync = () => setVisible(onScreen && panel?.getAttribute('aria-hidden') !== 'true')
    const intersection = window.IntersectionObserver && new IntersectionObserver(entries => {
      onScreen = entries[entries.length - 1].isIntersecting
      sync()
    })
    const visibility = panel && new MutationObserver(sync)
    visibility?.observe(panel, { attributes: true, attributeFilter: ['aria-hidden'] })
    intersection?.observe(node)
    sync()
    return () => {
      visibility?.disconnect()
      intersection?.disconnect()
    }
  }, [still])

  const animate = visible && !still
  useEffect(() => {
    if (!animate) return
    const node = host.current
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    let active = true, instance
    function lost(event) {
      event.preventDefault()
      node.removeAttribute('data-ready')
      setRenderer(null)
    }
    function setup() {
      if (!active) return
      instance = create(canvas)
      if (instance) {
        node.appendChild(canvas)
        setRenderer(instance)
      }
    }
    let create
    import('./strandsRenderer').then(module => {
      if (!active) return
      create = module.createStrandsRenderer
      canvas.addEventListener('webglcontextlost', lost)
      canvas.addEventListener('webglcontextrestored', setup)
      setup()
    }).catch(() => { /* Preserve the CSS orb if the renderer cannot load. */ })
    return () => {
      active = false
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', setup)
      instance?.dispose()
      canvas.remove()
      node.removeAttribute('data-ready')
      setRenderer(null)
    }
  }, [animate])

  useEffect(() => {
    if (!renderer || !animate) return
    const node = host.current
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame, last
    const draw = now => {
      if (document.hidden) return
      const freeze = paused || reduced.matches || expression === 'sleeping' || speed === 0
      if (!freeze) frame = requestAnimationFrame(draw)
      if (!freeze && last && now - last < (expression === 'idle' ? 49 : 32)) return
      const dt = last && !freeze ? Math.min(.06, (now - last) / 1000) : 0
      last = now
      renderer.draw({
        dt, speed, energy: paused ? .1 : energy[expression],
        vocal: !freeze && (expression === 'speaking' || expression === 'listening'),
        hueShift: expression === 'error' ? -.1 : expression === 'searching' ? .08 : 0,
        size: Math.round(size * Math.min(window.devicePixelRatio || 1, 2)),
      })
      node.dataset.ready = 'true'
    }
    const restart = () => {
      cancelAnimationFrame(frame)
      last = 0
      draw(performance.now())
    }
    restart()
    reduced.addEventListener('change', restart)
    document.addEventListener('visibilitychange', restart)
    return () => {
      cancelAnimationFrame(frame)
      reduced.removeEventListener('change', restart)
      document.removeEventListener('visibilitychange', restart)
    }
  }, [animate, renderer, paused, expression, size, speed])

  return <span ref={host} className="mira-strands" role="img" aria-label={`Mira ${expression}`} />
}
