import { faceRequest } from './faceClock'

const key = 'talio:paired-clock'
const valid = slug => typeof slug === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(slug)

export function saveClock(slug) {
  try { if (valid(slug)) localStorage.setItem(key, slug) } catch {}
}

export function forgetClock(slug) {
  try { if (localStorage.getItem(key) === slug) localStorage.removeItem(key) } catch {}
}

export async function openClock(signal) {
  let slug
  try { slug = localStorage.getItem(key) } catch {}
  if (valid(slug)) {
    try {
      await faceRequest({ action: 'status' }, slug, signal)
      return { path: '/clock/' + slug }
    } catch (error) {
      if (error.status !== 401) throw error
      forgetClock(slug)
    }
  }
  const { organisations } = await faceRequest({ action: 'directory' }, 'directory', signal)
  return { organisations: organisations.filter(item => valid(item.slug)) }
}
