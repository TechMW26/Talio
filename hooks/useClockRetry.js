import { useEffect, useState } from 'react'

// Retry only startup reads. Never repeat a pairing code submission or a punch.
export default function useClockRetry(disconnected) {
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!disconnected) return
    const retry = () => {
      if (navigator.onLine !== false && !document.hidden) setAttempt(n => n + 1)
    }
    const timer = setTimeout(retry, Math.min(30000, 2000 * 2 ** attempt))
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [attempt, disconnected])
  return [attempt, () => setAttempt(n => n + 1)]
}
