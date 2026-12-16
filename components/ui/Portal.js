'use client'

import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

const subscribe = () => () => {}
const getBody = () => document.body
const serverBody = () => null

// The server and the first hydration render agree. A portal opened from an
// interaction renders immediately instead of waiting for a mount effect.
export default function Portal({ children }) {
  const body = useSyncExternalStore(subscribe, getBody, serverBody)
  return body ? createPortal(children, body) : null
}
