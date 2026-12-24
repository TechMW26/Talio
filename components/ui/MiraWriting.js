'use client'

import { createContext, forwardRef, useContext, useState } from 'react'
import styles from './MiraWriting.module.css'
import DraftDialog from './MiraDraftDialog'

// Only authenticated layouts opt in. Never infer which credential to use from
// whichever tokens happen to be present in the browser.
export const MiraWritingScope = createContext(null)

export function MiraWriteButton({ onClick, disabled, busy, label = 'Write with Mira', ...props }) {
  const scope = useContext(MiraWritingScope)
  if (!scope) return null
  return <button type="button" className={styles.trigger} onClick={onClick} disabled={disabled || busy}
    aria-busy={busy || undefined} aria-label={label} title={label} {...props}>
    <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m15 5 4 4M4 20l4.5-1L20 7.5a2.83 2.83 0 0 0-4-4L4.5 15Z" />
      <path d="M12 20h8" />
    </svg>
    {busy ? 'Writing…' : 'Write with Mira'}
  </button>
}

// Preserve the original control (including its ref, validation and autosizing).
// Keep the writing action outside the input so it never covers a line of text.
export function withMiraWriting(Control) {
  const Field = forwardRef(function MiraWritingField({ mira, ...props }, ref) {
    const scope = useContext(MiraWritingScope)
    const [open, setOpen] = useState(false)
    const config = typeof mira === 'string' ? { label: mira } : mira
    const fieldLabel = props['aria-label'] ?? (props.label || props['aria-labelledby'] ? undefined : config?.label)
    const control = <Control {...props} aria-label={fieldLabel} ref={ref} />
    if (!scope || mira === false || props.readOnly || props.isReadOnly || props.disabled || props.isDisabled ||
        (!props.onChange && !props.onValueChange)) return control

    const label = [config?.label, props.label, props['aria-label'], props.placeholder, props.name]
      .find(value => typeof value === 'string' && value.trim())?.trim().slice(0, 120) || 'Text'
    const layout = String(props.className || '').split(/\s+/).filter(token => /(?:^|:)(col-span-|row-span-|flex-1$|grow$)/.test(token)).join(' ')
    const apply = value => {
      // Match the two existing controlled-field contracts, including named
      // forms which use one change handler for every key.
      if (props.onValueChange) props.onValueChange(value)
      else {
        const target = { name: props.name, id: props.id, type: 'textarea', value }
        props.onChange({ target, currentTarget: target })
      }
      setOpen(false)
    }
    return <span className={`${styles.field} ${layout}`}>
      <MiraWriteButton aria-haspopup="dialog" label={`Write with Mira: ${label}`} onClick={() => setOpen(true)} />
      {control}
      {open && <DraftDialog scope={scope} label={label} config={config} value={props.value ?? ''}
        maxLength={props.maxLength} onApply={apply} onDismiss={() => setOpen(false)} />}
    </span>
  })
  Field.displayName = 'MiraWritingField'
  return Field
}

export const MiraTextarea = withMiraWriting('textarea')
