import { redirect } from 'next/navigation'
import { ORGANOGRAM_ENABLED } from '@/lib/organogramAccess'

// Old links and bookmarks to the organogram go to the dashboard while it is off.
export default function OrganogramLayout({ children }) {
  if (!ORGANOGRAM_ENABLED) redirect('/dashboard')
  return children
}
