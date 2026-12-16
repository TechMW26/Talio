'use client'

import { forwardRef } from 'react'
import { Popover as HeroPopover, Dropdown as HeroDropdown, Select as HeroSelect, Autocomplete as HeroAutocomplete, Tooltip as HeroTooltip } from '@heroui/react'
import { popupProps } from '@/lib/client/fernlyMotion'

function popup(Component, nested = false) {
  return forwardRef(function PopupMotion(props, ref) {
    if (!nested) return <Component {...props} {...popupProps(props)} ref={ref} />
    // Select builds its own content slot (including Fernly's radius). Adding
    // popoverProps.classNames would replace that slot, so mark the base instead.
    const popover = props.popoverProps || {}
    const animate = !props.disableAnimation && !popover.disableAnimation
    return <Component {...props} ref={ref} disableAnimation popoverProps={{
      ...popover, disableAnimation: true,
      className: [popover.className, animate && 'talio-popup-panel'].filter(Boolean).join(' '),
    }} />
  })
}

export const Popover = popup(HeroPopover)
export const Dropdown = popup(HeroDropdown)
export const Tooltip = popup(HeroTooltip)
export const Select = popup(HeroSelect, true)
export const Autocomplete = popup(HeroAutocomplete, true)
