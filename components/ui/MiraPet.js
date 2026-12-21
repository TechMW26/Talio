'use client'

import { memo, useRef } from 'react'
import { RobotHead } from 'robot-heads'
import MiraStrands from './MiraStrands'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import useMiraOrbState from '@/hooks/useMiraOrbState'
import useMiraRobotState from '@/hooks/useMiraRobotState'
import { miraRobotState, MIRA_ROBOT_COLORS } from '@/lib/miraRobotState'

// Keep each renderer mounted across activity changes, swapping only by device.
export default memo(function MiraPet({ size = 40, isThinking = false, state, speed = 1, paused = false }) {
  const activity = useMiraOrbState()
  const viewport = useDashboardViewport()
  const canvas = useRef(null)
  const phase = state || (activity !== 'breathing' ? activity : isThinking ? 'solving' : 'breathing')
  const mobile = viewport && viewport !== 'desktop' && !window.talioDesktop?.isDesktopApp
  // Tiny reply icons follow the message itself, not global sleep/feedback timers.
  const expression = useMiraRobotState(miraRobotState(phase), mobile ? null : canvas, !mobile || size >= 32)
  return (
    <span data-mira-orb-state={phase} data-mira-robot-state={mobile ? undefined : expression}
      className="inline-flex shrink-0 items-center justify-center align-middle"
      style={{ width: size, height: size, background: 'transparent' }}>
      {mobile ? (
        <MiraStrands size={size} expression={expression} speed={speed} paused={paused} />
      ) : viewport && (
        <RobotHead ref={canvas} shape="circle" state={expression} size={size}
          {...MIRA_ROBOT_COLORS} antenna={false} floorShadow={false}
          interactive speed={speed} paused={paused} aria-label={`Mira ${expression}`} />
      )}
    </span>
  )
})
