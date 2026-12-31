import { workerSignal } from '@/lib/services/windowsWorker.server'

export async function POST(request) {
  const headers = { 'Cache-Control': 'no-store' }
  const token = /^Watchdog ([\w.-]{40,1024})$/.exec(request.headers.get('authorization'))?.[1]
  if (!token || Number(request.headers.get('content-length')) > 16) return new Response(null, { status: 401 })
  try {
    const result = await workerSignal(token, await request.text(), request.headers.get('x-talio-watchdog'))
    return new Response(result, { status: result ? 200 : 401, headers })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}
