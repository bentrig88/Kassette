/**
 * GET /api/token: a fresh MusicKit developer token, signed with the private key
 * held in Vercel's server-side env (never in the browser bundle). Each token is
 * valid for 30 days and the CDN keeps the response for a day, so a served token
 * always has weeks left and nobody renews it by hand.
 *
 * Self-contained on purpose: Vercel's ESM functions need file extensions on
 * relative imports, so this file imports nothing local. `npm run dev` reuses
 * `tokenResponse` via the dev route in vite.config.ts.
 */
import { createPrivateKey, createSign } from 'node:crypto'

export interface TokenConfig {
  keyId: string
  teamId: string
  privateKey: string
}

/** 30 days. Apple's ceiling is ~6 months; shorter limits a leaked token's use. */
export const TOKEN_LIFETIME_S = 2592000

const SUCCESS_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800'

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url')
}

/** ES256 JWT, exactly as generate-token.mjs makes it, plus an optional origin lock. */
export function mintDeveloperToken(
  config: TokenConfig,
  nowMs: number,
  origins?: string[],
): { token: string; expiresAt: number } {
  const iat = Math.floor(nowMs / 1000)
  const exp = iat + TOKEN_LIFETIME_S
  const header = { alg: 'ES256', kid: config.keyId }
  const payload: { iss: string; iat: number; exp: number; origin?: string[] } = { iss: config.teamId, iat, exp }
  if (origins && origins.length > 0) payload.origin = origins
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`
  const signature = createSign('SHA256')
    .update(signingInput)
    .sign({ key: createPrivateKey(config.privateKey), dsaEncoding: 'ieee-p1363' })
  return { token: `${signingInput}.${base64url(signature)}`, expiresAt: exp * 1000 }
}

/**
 * Rebuild canonical PEM from however the key was pasted: quoted, CRLF / CR,
 * literal `\n`, indented, line breaks stripped or turned into spaces (what a
 * single-line Secret field can do), or just the base64 body. The base64
 * between the markers is all that matters; it's re-wrapped at 64 columns.
 */
function normalizeKey(raw: string): string {
  const text = raw.replace(/\\r/g, '').replace(/\\n/g, '\n')
  const marked = text.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/)
  const label = marked ? marked[1] : 'PRIVATE KEY'
  const body = (marked ? marked[2] : text).replace(/[^A-Za-z0-9+/=]/g, '')
  if (!body) return ''
  return `-----BEGIN ${label}-----\n${(body.match(/.{1,64}/g) ?? []).join('\n')}\n-----END ${label}-----\n`
}

/** Why signing failed, without a single character of the key: OpenSSL's error code and the body's length. */
function failureDetail(err: unknown, pem: string): { code: string; base64Length: number } {
  const code = (err as { code?: unknown } | null)?.code
  const base64Length = pem.split('\n').filter((line) => line && !line.startsWith('-----')).join('').length
  return { code: typeof code === 'string' ? code : 'unknown', base64Length }
}

export function tokenConfigFromEnv(env: Record<string, string | undefined>): TokenConfig | null {
  const keyId = env.APPLE_MUSIC_KEY_ID?.trim()
  const teamId = env.APPLE_MUSIC_TEAM_ID?.trim()
  const privateKey = env.APPLE_MUSIC_PRIVATE_KEY ? normalizeKey(env.APPLE_MUSIC_PRIVATE_KEY) : ''
  if (!keyId || !teamId || !privateKey) return null
  return { keyId, teamId, privateKey }
}

function toOrigin(value: string): string {
  const host = value.trim().replace(/\/+$/, '')
  return /^https?:\/\//.test(host) ? host : `https://${host}`
}

/**
 * The sites this deployment's tokens may be used on, from Vercel's own system
 * env (never the request, so a forged Host can't steer it and the CDN-cached
 * token is the same for everyone). `undefined` = no origin claim: the lock is
 * switched off (`APPLE_MUSIC_TOKEN_ORIGIN_LOCK=off`) or nothing is known (dev).
 */
export function originsFromEnv(env: Record<string, string | undefined>): string[] | undefined {
  if (env.APPLE_MUSIC_TOKEN_ORIGIN_LOCK?.trim().toLowerCase() === 'off') return undefined
  const hosts = [
    env.VERCEL_PROJECT_PRODUCTION_URL,
    env.VERCEL_URL,
    env.VERCEL_BRANCH_URL,
    ...(env.APPLE_MUSIC_TOKEN_ORIGINS ?? '').split(','),
  ]
  const origins = [...new Set(hosts.filter((h): h is string => !!h && h.trim() !== '').map(toOrigin))]
  return origins.length > 0 ? origins : undefined
}

/** 200 `{ token, expiresAt }` (CDN-cached), 503 not-configured, 500 sign-failed. */
export function tokenResponse(config: TokenConfig | null, origins: string[] | undefined, nowMs: number): Response {
  if (!config) {
    return Response.json({ error: 'not-configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
  try {
    const { token, expiresAt } = mintDeveloperToken(config, nowMs, origins)
    return Response.json({ token, expiresAt }, { status: 200, headers: { 'Cache-Control': SUCCESS_CACHE } })
  } catch (err) {
    // Never the error's message (it could quote key material): only its code and the key's length.
    const detail = failureDetail(err, config.privateKey)
    console.error('[api/token] sign-failed', detail)
    return Response.json({ error: 'sign-failed', detail }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}

export function GET(): Response {
  return tokenResponse(tokenConfigFromEnv(process.env), originsFromEnv(process.env), Date.now())
}
