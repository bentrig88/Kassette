import { isUsableToken } from '../lib/tokenShape'

/**
 * The MusicKit developer token, fetched once from /api/token (signed
 * server-side, renews itself — see api/token.ts). Anything going wrong there
 * falls back to the token baked into the build, so sign-in keeps working.
 */

export const TOKEN_FETCH_TIMEOUT_MS = 4000

const BAKED_TOKEN = import.meta.env.VITE_APPLE_MUSIC_DEVELOPER_TOKEN ?? ''

let pending: Promise<string> | null = null

/** DEV only: `?token-fail=error` fails the fetch, `?token-fail=hang` lets it time out. */
function devFailMode(): 'error' | 'hang' | null {
  if (!import.meta.env.DEV) return null
  const v = new URLSearchParams(window.location.search).get('token-fail')
  return v === 'error' || v === 'hang' ? v : null
}

async function fetchServerToken(): Promise<string | null> {
  const fail = devFailMode()
  if (fail === 'error') return null
  // A plain controller + timer rather than AbortSignal.timeout (Safari < 16
  // lacks it, and a throw here would skip the fallback).
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(() => controller.abort(), TOKEN_FETCH_TIMEOUT_MS)
  try {
    if (fail === 'hang') {
      // A request that never answers: only the timeout ends it.
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }
    const res = await fetch('/api/token', { signal })
    if (!res.ok) return null
    const body: unknown = await res.json()
    const token = (body as { token?: unknown } | null)?.token
    return isUsableToken(token, Date.now(), window.location.origin) ? token : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function resolveToken(): Promise<string> {
  const token = await fetchServerToken()
  if (token) return token
  if (isUsableToken(BAKED_TOKEN, Date.now())) {
    if (import.meta.env.DEV) console.info('[kassette] /api/token unavailable, using the baked VITE_ token')
    return BAKED_TOKEN
  }
  throw new Error('no-developer-token')
}

/** Shared by every caller; a failed attempt isn't kept, so the next call retries. */
export function getDeveloperToken(): Promise<string> {
  if (!pending) {
    pending = resolveToken()
    pending.catch(() => { pending = null })
  }
  return pending
}
