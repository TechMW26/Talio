'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { getTimezone } from '@/lib/timezone'

const CompanyTimezone = createContext(null)
export const useCompanyTimezone = fallback => useContext(CompanyTimezone) || getTimezone(fallback)

export function CompanyTimezoneProvider({ children }) {
  const [zone, setZone] = useState(null)
  useEffect(() => {
    let request
    const refresh = async () => {
      request?.abort()
      const token = localStorage.getItem('token')
      if (!token) return setZone(null)
      request = new AbortController()
      const { signal } = request
      try {
        const response = await fetch('/api/company/settings?clock=1', {
          headers: { Authorization: 'Bearer ' + token }, signal, cache: 'no-store',
        })
        const result = await response.json()
        if (!signal.aborted && response.ok && result.success && token === localStorage.getItem('token')) {
          setZone(getTimezone(result.data))
        }
      } catch { /* Keep the last known company clock while offline. */ }
    }
    const onStorage = event => { if (event.key === 'token' || !event.key) { setZone(null); refresh() } }
    refresh()
    window.addEventListener('talio:company-settings-saved', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', onStorage)
    return () => {
      request?.abort()
      window.removeEventListener('talio:company-settings-saved', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return <CompanyTimezone.Provider value={zone}>{children}</CompanyTimezone.Provider>
}
