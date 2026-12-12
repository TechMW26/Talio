export async function copyTextToClipboard(text) {
  if (!text) {
    throw new Error('Nothing to copy')
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch {
    // Fall through to the selection-based fallback for restricted browsers
    // and the desktop app, which may refuse clipboard permission.
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  // Inside an open dialog the focus trap blocks selecting text outside it,
  // which made the copy silently empty; put the helper inside the dialog.
  const previousFocus = document.activeElement
  const host = previousFocus?.closest?.('[role="dialog"]') || document.body
  host.appendChild(textarea)
  textarea.focus({ preventScroll: true })
  textarea.select()

  try {
    if (!document.execCommand('copy')) {
      throw new Error('Clipboard access was denied')
    }
  } finally {
    textarea.remove()
    if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus({ preventScroll: true })
  }
}
