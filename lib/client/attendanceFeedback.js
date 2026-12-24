import toast from '@/utils/toast'

// Keep the reminder in the same dismissible confirmation, with one sound.
export function showCheckInSuccess(result, includeAddress = false) {
  const message = includeAddress ? 'Clocked in successfully' : 'Clocked in successfully!'
  const address = result.data?.location?.checkIn?.address
  const detail = result.warning || (includeAddress && (address || 'Location captured'))
  const text = [message, detail, result.desktopReminder].filter(Boolean).join('\n')
  if (result.desktopReminder) return toast.success(text, { id: 'desktop-reminder', duration: 10000 })
  return includeAddress ? toast.success(text, { duration: 4000 }) : toast.success(text)
}
