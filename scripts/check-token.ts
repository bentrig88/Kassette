/**
 * Checks for the developer-token signer (api/token.ts) and the client's token
 * test (src/lib/tokenShape.ts). Uses a throwaway key pair — never the real .p8.
 * Run: npm run check:token
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import {
  GET,
  mintDeveloperToken,
  originsFromEnv,
  tokenConfigFromEnv,
  tokenResponse,
} from '../api/token.ts'
import type { TokenConfig } from '../api/token.ts'
import { isUsableToken } from '../src/lib/tokenShape.ts'

const NOW = 1_800_000_000_000
const SUCCESS_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const CONFIG: TokenConfig = { keyId: 'KEYID12345', teamId: 'TEAMID1234', privateKey: PEM }
const ENV = { APPLE_MUSIC_KEY_ID: 'KEYID12345', APPLE_MUSIC_TEAM_ID: 'TEAMID1234', APPLE_MUSIC_PRIVATE_KEY: PEM }

function decode(part: string): unknown {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
}

function verifies(token: string, key: KeyObject = publicKey): boolean {
  const [h, p, s] = token.split('.')
  return verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))
}

let count = 0
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn()
    count++
  } catch (err) {
    console.error(`FAIL check: ${name}`)
    console.error(err)
    process.exit(1)
  }
}

await check('token shape', () => {
  const { token, expiresAt } = mintDeveloperToken(CONFIG, NOW)
  const parts = token.split('.')
  assert.equal(parts.length, 3)
  for (const part of parts) assert.match(part, /^[A-Za-z0-9_-]+$/)
  assert.deepEqual(decode(parts[0]), { alg: 'ES256', kid: 'KEYID12345' })
  assert.deepEqual(decode(parts[1]), { iss: 'TEAMID1234', iat: 1_800_000_000, exp: 1_802_592_000 })
  assert.equal(expiresAt, 1_802_592_000_000)
})

await check('signature verifies', () => {
  assert.equal(verifies(mintDeveloperToken(CONFIG, NOW).token), true)
})

await check('origins go in the claim', () => {
  const { token } = mintDeveloperToken(CONFIG, NOW, ['https://a.example'])
  const payload = decode(token.split('.')[1]) as { origin?: unknown }
  assert.deepEqual(payload.origin, ['https://a.example'])
})

await check('env config', () => {
  assert.equal(tokenConfigFromEnv({}), null)
  for (const name of Object.keys(ENV)) {
    assert.equal(tokenConfigFromEnv({ ...ENV, [name]: '  ' }), null, `${name} blank`)
  }
  // The key comes back as canonical PEM (Node's own export already is), the IDs as given.
  assert.deepEqual(tokenConfigFromEnv(ENV), CONFIG)
})

await check('messy pasted key still signs', () => {
  const quotedCrlf = `"${PEM.replace(/\n/g, '\r\n')}"  \n`
  const escaped = PEM.replace(/\n/g, '\\n')
  // What a single-line Secret field can do to a multi-line paste.
  const stripped = PEM.replace(/\n/g, '')
  const spaced = PEM.replace(/\n/g, ' ')
  const indented = PEM.split('\n').map((line) => `   ${line}`).join('\n')
  const crOnly = PEM.replace(/\n/g, '\r')
  const bodyOnly = PEM.split('\n').filter((line) => line && !line.startsWith('-----')).join('')
  for (const pasted of [quotedCrlf, escaped, stripped, spaced, indented, crOnly, bodyOnly]) {
    const config = tokenConfigFromEnv({ ...ENV, APPLE_MUSIC_PRIVATE_KEY: pasted })
    assert.ok(config)
    assert.equal(verifies(mintDeveloperToken(config, NOW).token), true)
  }
})

await check('origins from env', () => {
  const env = {
    VERCEL_PROJECT_PRODUCTION_URL: 'kassette.example.app',
    VERCEL_URL: 'kassette-abc.vercel.app',
    VERCEL_BRANCH_URL: 'kassette.example.app',
    APPLE_MUSIC_TOKEN_ORIGINS: ' https://extra.example/, other.example ',
  }
  assert.deepEqual(originsFromEnv(env), [
    'https://kassette.example.app',
    'https://kassette-abc.vercel.app',
    'https://extra.example',
    'https://other.example',
  ])
  assert.equal(originsFromEnv({ ...env, APPLE_MUSIC_TOKEN_ORIGIN_LOCK: 'off' }), undefined)
  assert.equal(originsFromEnv({}), undefined)
})

await check('success response', async () => {
  const res = tokenResponse(CONFIG, undefined, NOW)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /application\/json/)
  assert.equal(res.headers.get('cache-control'), SUCCESS_CACHE)
  const body = (await res.json()) as { token: string; expiresAt: number }
  assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'token'])
  assert.equal(body.expiresAt, 1_802_592_000_000)
  assert.equal(verifies(body.token), true)
})

await check('not configured', async () => {
  const res = tokenResponse(null, undefined, NOW)
  assert.equal(res.status, 503)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await res.json(), { error: 'not-configured' })
})

await check('sign failure says why, without the key', async () => {
  // A truncated real key: base64 that looks like key material but doesn't parse.
  const body = PEM.split('\n').filter((line) => line && !line.startsWith('-----')).join('')
  const truncated = body.slice(0, 60)
  const broken = { ...CONFIG, privateKey: `-----BEGIN PRIVATE KEY-----\n${truncated}\n-----END PRIVATE KEY-----` }
  const res = tokenResponse(broken, undefined, NOW)
  assert.equal(res.status, 500)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const text = await res.text()
  for (let i = 0; i + 12 <= truncated.length; i += 6) assert.equal(text.includes(truncated.slice(i, i + 12)), false)
  const parsed = JSON.parse(text) as { error: string; detail: { code: unknown; base64Length: unknown } }
  assert.deepEqual(Object.keys(parsed).sort(), ['detail', 'error'])
  assert.equal(parsed.error, 'sign-failed')
  assert.equal(parsed.detail.base64Length, 60)
  assert.equal(typeof parsed.detail.code, 'string')
})

await check('GET reads process.env', () => {
  Object.assign(process.env, ENV)
  try {
    assert.equal(GET().status, 200)
  } finally {
    for (const name of Object.keys(ENV)) delete process.env[name]
  }
})

// ── Client: is what /api/token answered really a token? ──────────────────────

const PAD = 'x'.repeat(16)
function fakeToken(payload: string): string {
  return `${PAD}.${Buffer.from(payload).toString('base64url').padEnd(16, 'A')}.${PAD}`
}
const withExp = (exp: number) => fakeToken(JSON.stringify({ iss: 'T', exp }))

await check('usable token', () => {
  assert.equal(isUsableToken(withExp(NOW / 1000 + 3600), NOW), true)
  assert.equal(isUsableToken(mintDeveloperToken(CONFIG, NOW).token, NOW), true)
})

await check('expired or about to expire', () => {
  assert.equal(isUsableToken(withExp(NOW / 1000 - 1), NOW), false)
  assert.equal(isUsableToken(withExp(NOW / 1000 + 30), NOW), false)
})

await check('html is not a token', () => {
  assert.equal(isUsableToken('<!doctype html><html><head><title>Kassette</title></head></html>', NOW), false)
  assert.equal(isUsableToken('not-a-jwt', NOW), false)
  assert.equal(isUsableToken(undefined, NOW), false)
  assert.equal(isUsableToken(42, NOW), false)
  assert.equal(isUsableToken(fakeToken('this is not json at all'), NOW), false)
})

await check('locked to another site', () => {
  const locked = mintDeveloperToken(CONFIG, NOW, ['https://kassette.example.app']).token
  // Opened on an address the lock doesn't list → not usable, so the fallback takes over.
  assert.equal(isUsableToken(locked, NOW, 'https://kassette-other.vercel.app'), false)
  assert.equal(isUsableToken(locked, NOW, 'https://kassette.example.app'), true)
  // No origin claim (dev tokens, the baked token) → fine anywhere.
  assert.equal(isUsableToken(mintDeveloperToken(CONFIG, NOW).token, NOW, 'http://localhost:5174'), true)
})

console.log(`ok ${count} checks`)
