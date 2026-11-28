/**
 * Is this a developer token MusicKit will take? Three base64url parts of 16+
 * characters (MusicKit's own check) whose payload has an `exp` more than a
 * minute away (MusicKit throws on an expired token) and, when the token is
 * origin-locked, whose lock includes `pageOrigin` (Apple refuses it anywhere
 * else, e.g. on a production alias the lock doesn't list). Guards against
 * anything else answering /api/token — an HTML page, an error, a stale token.
 * No imports and no import.meta, so `npm run check:token` can test it in Node.
 */
const JWT_SHAPE = /^[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}$/

/** A token this close to expiry counts as expired. */
const EXPIRY_MARGIN_MS = 60_000

export function isUsableToken(token: unknown, nowMs: number, pageOrigin?: string): token is string {
  if (typeof token !== 'string' || !JWT_SHAPE.test(token)) return false
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload: unknown = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')))
    if (typeof payload !== 'object' || payload === null) return false
    const { exp, origin } = payload as { exp?: unknown; origin?: unknown }
    if (pageOrigin !== undefined && Array.isArray(origin) && !origin.includes(pageOrigin)) return false
    return typeof exp === 'number' && exp * 1000 > nowMs + EXPIRY_MARGIN_MS
  } catch {
    return false
  }
}
