# Self-renewing Developer Token Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The site signs its own 30-day MusicKit developer tokens server-side (`/api/token`), so the token never lapses and nobody renews it by hand.

**Architecture:**
- **One self-contained Vercel function file, `api/token.ts`.** It holds the pure signing helpers and the `GET` handler, and is reused in dev by a small Vite plugin.
- **The client fetches the token once at boot** (`src/services/developerToken.ts`). It falls back to the baked `VITE_` token on any failure.
- **Checks:** a Node check script (built-in type stripping) tests the pure parts. Browser checks cover the wiring.

**Tech Stack:** Vercel Node.js functions (web-standard `GET`), `node:crypto` (ES256), Vite 7 plugin API, TypeScript 5.9, Node 22.13 (`--experimental-strip-types`).

**Spec:** `docs/superpowers/specs/2026-11-28-token-renewal-design.md`

## Global Constraints
- **No new dependencies.** Only `node:crypto` on the server.
- **No `vercel.json`.** No changes to the UI, the sign-in flow or try-it behaviour.
- **The private key never reaches the browser bundle, a log, git, or a response body.**
  - Its env names carry no `VITE_` prefix.
  - Never print key material, the Key ID or the Team ID in chat or in command output. Print booleans instead (`kid matches: true`).
- **The token:**
  - Header `{ alg: 'ES256', kid }`.
  - Claims `{ iss, iat, exp: iat + 2592000 }` (30 days), plus `origin` only when the lock applies.
  - Signature `createSign('SHA256')` with `dsaEncoding: 'ieee-p1363'`, base64url-encoded with no padding.
- **Success response:** `200 { token, expiresAt }` (`expiresAt` in epoch ms), with `Cache-Control: public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800`.
- **Errors**, both with `Cache-Control: no-store` and nothing else in the body:
  - `503 { error: 'not-configured' }`;
  - `500 { error: 'sign-failed' }`.
- **Env names:**
  - Server: `APPLE_MUSIC_PRIVATE_KEY`, `APPLE_MUSIC_KEY_ID`, `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_TOKEN_ORIGINS` (optional, comma-separated), `APPLE_MUSIC_TOKEN_ORIGIN_LOCK=off`.
  - Dev only: `APPLE_MUSIC_PRIVATE_KEY_PATH`, an absolute path.
- **Origins** come from `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL` and `VERCEL_BRANCH_URL`, never from the request. Dev tokens have no origin claim.
- **Client timeout:** 4 s. The baked `VITE_APPLE_MUSIC_DEVELOPER_TOKEN` stays as the fallback.
- **Gates:** `npm run lint`, `npm run build` and `npm run check:token`. The project has no test runner.
- **Setup:** run `npm ci` in the worktree before Task 1. Dev servers run in Terminal panel tabs.

## Review Focus
1. **A key pasted into Vercel with CRLF line endings, surrounding quotes, or trailing whitespace.** It must still sign. Pinned by `check: messy pasted key still signs` (Task 1).
2. **`/api/token` answered by something that isn't the function,** such as an HTML page with status 200 (vite preview's SPA fallback, Vercel's protection page). The client must fall back and never hand HTML to MusicKit. Pinned by `check: html is not a token` (Task 3) and the non-JSON path in Task 3's browser checks.
3. **The function failing only on Vercel,** for example a module-format error or an env var missing on Preview. The app keeps working on the fallback, which would hide it. The preview check must therefore open `/api/token` directly and see 200 JSON (Handoff step 3).
4. **Error responses leaking key material,** for example through a stack trace. Pinned by `check: sign failure body is bare` (Task 1).
5. **Many callers at once:** the boot prefetch, `configureMusicKit` and 8 chart requests. They must share one request, and a failed attempt must not be kept for the whole session. Pinned by the one-request browser check and `?token-fail=error` (Task 3).

---

### Task 1: `api/token.ts`, the signer and handler, plus the check script

**Files:**
- Create: `api/token.ts`, `scripts/check-token.ts`
- Modify: `tsconfig.node.json` (`include` → `["vite.config.ts", "api", "scripts/*.ts"]`); `package.json` (script `"check:token": "node --experimental-strip-types scripts/check-token.ts"`)

**Interfaces:**
- Produces, all from `api/token.ts` (no relative imports in this file):
  - `interface TokenConfig { keyId: string; teamId: string; privateKey: string }`
  - `const TOKEN_LIFETIME_S = 2592000`
  - `mintDeveloperToken(config: TokenConfig, nowMs: number, origins?: string[]): { token: string; expiresAt: number }`
  - `tokenConfigFromEnv(env: Record<string, string | undefined>): TokenConfig | null`. It returns null when any of the three is missing or blank. The key is normalised: trim it, strip one pair of surrounding quotes, turn literal `\n` into a newline, and turn `\r\n` into `\n`.
  - `originsFromEnv(env: Record<string, string | undefined>): string[] | undefined`. It returns `undefined` when `APPLE_MUSIC_TOKEN_ORIGIN_LOCK` is `off`, or when the list would be empty. Otherwise it returns de-duplicated origins in this order: production, `VERCEL_URL`, branch, then the extras. Extras are trimmed, given `https://` when they have no scheme, and lose any trailing `/`.
  - `tokenResponse(config: TokenConfig | null, origins: string[] | undefined, nowMs: number): Response`. It returns the success or error responses from Global Constraints. A signing throw becomes a 500.
  - `GET(): Response` = `tokenResponse(tokenConfigFromEnv(process.env), originsFromEnv(process.env), Date.now())`.

- [ ] **Step 1: Write `scripts/check-token.ts`**

  The script uses `node:assert/strict`. It generates a throwaway P-256 key pair with `generateKeyPairSync('ec', { namedCurve: 'P-256' })` and exports it as PKCS#8 PEM. It imports from `'../api/token.ts'`. It prints `ok N checks`, and exits 1 on the first failure. Fixed values: `NOW = 1_800_000_000_000`, keyId `'KEYID12345'`, teamId `'TEAMID1234'`.
  - `check: token shape`: three dot-separated parts matching `/^[A-Za-z0-9_-]+$/`. The header deep-equals `{ alg: 'ES256', kid: 'KEYID12345' }`. The payload deep-equals `{ iss: 'TEAMID1234', iat: 1_800_000_000, exp: 1_802_592_000 }`, with no `origin`. `expiresAt === 1_802_592_000_000`.
  - `check: signature verifies`: `verify('sha256', Buffer.from(h + '.' + p), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig) === true`.
  - `check: origins go in the claim`: minting with `['https://a.example']` gives `payload.origin` deep-equal to `['https://a.example']`.
  - `check: env config`:
    - `tokenConfigFromEnv({})` is `null`.
    - It is also `null` with any one of the three vars set to `'  '`.
    - With all three set, it returns the config.
  - `check: messy pasted key still signs`: the PEM wrapped in quotes, with `\r\n` line endings and a trailing `'  \n'`, still signs. So does the PEM with real newlines replaced by literal `\n`. Both tokens verify.
  - `check: origins from env`:
    - Input: `{ VERCEL_PROJECT_PRODUCTION_URL: 'kassette.example.app', VERCEL_URL: 'kassette-abc.vercel.app', VERCEL_BRANCH_URL: 'kassette.example.app', APPLE_MUSIC_TOKEN_ORIGINS: ' https://extra.example/, other.example ' }`.
    - Expected output: `['https://kassette.example.app', 'https://kassette-abc.vercel.app', 'https://extra.example', 'https://other.example']`.
    - Adding `APPLE_MUSIC_TOKEN_ORIGIN_LOCK: 'off'` gives `undefined`.
    - `originsFromEnv({})` gives `undefined`.
  - `check: success response`: status 200, `content-type` contains `application/json`, and `cache-control` is exactly the success value. The body has `{ token, expiresAt }`, and its token verifies.
  - `check: not configured`: `tokenResponse(null, undefined, NOW)` gives 503 with `cache-control: no-store`, and the body deep-equals `{ error: 'not-configured' }`.
  - `check: sign failure body is bare`: a config whose `privateKey` is `'-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----'` gives 500 with `no-store`. The body deep-equals `{ error: 'sign-failed' }`, and its text does not contain `'not-a-key'`.
  - `check: GET reads process.env`: set the three vars on `process.env` and call `GET()`. Expect 200. Delete them afterwards.

- [ ] **Step 2: Run it and see it fail**
  Run: `npm run check:token`
  Expected: FAIL, with `ERR_MODULE_NOT_FOUND` for `api/token.ts`.

- [ ] **Step 3: Implement `api/token.ts`** with the Interfaces above. Base64url uses `Buffer.from(...).toString('base64url')`. Sign with `createSign('SHA256').update(signingInput).sign({ key: createPrivateKey(pem), dsaEncoding: 'ieee-p1363' })`. Use `Response.json(body, { status, headers })`.

- [ ] **Step 4: Run the checks, then the gates**
  Run: `npm run check:token && npm run lint && npm run build`
  Expected: `ok 10 checks`, lint clean, build succeeds. `tsc -b` now type-checks `api/` and `scripts/`.

- [ ] **Step 5: Commit**: `feat(token): /api/token signs 30-day MusicKit developer tokens`, adding `api/token.ts`, `scripts/check-token.ts`, `tsconfig.node.json` and `package.json`.

### Task 2: The dev route, `/api/token` on `npm run dev`

**Files:**
- Modify: `vite.config.ts`. `defineConfig(({ mode }) => …)` loads `loadEnv(mode, process.cwd(), '')` and adds the plugin.
- Local only, not committed: append `APPLE_MUSIC_KEY_ID`, `APPLE_MUSIC_TEAM_ID` (both copied from `generate-token.mjs` without printing them) and `APPLE_MUSIC_PRIVATE_KEY_PATH` (the absolute path of the `.p8` in the main checkout) to `.env.local`, in both the worktree and the main checkout.

**Interfaces:**
- Consumes: `tokenResponse`, `TokenConfig` from `./api/token.ts` (Task 1).
- Produces: `devTokenRoute(env: Record<string, string>): Plugin`. It is `apply: 'serve'`, and its `configureServer` mounts `/api/token`.
  - **Per request:** it reads the `.p8` at `APPLE_MUSIC_PRIVATE_KEY_PATH`. Without both IDs, or with an unreadable file, it passes config `null` (giving the 503).
  - **Response:** it calls `tokenResponse(config, undefined, Date.now())`, so there is no origin claim. It copies the status and headers to Node's `res`, but overrides `Cache-Control` to `no-store` so dev env changes are never hidden by the browser cache, then writes `await response.text()`.

- [ ] **Step 1: Before implementing, see the route missing.** Start the worktree's dev server on 5174 in a Terminal tab, using `npx vite --port 5174 --strictPort`. Run `curl -s -o /dev/null -w '%{http_code} %{content_type}\n' localhost:5174/api/token`.
  Expected: `200 text/html`, Vite's SPA fallback. There is no token route yet.
- [ ] **Step 2: Implement `devTokenRoute`** and add the `.env.local` lines, then restart the dev server.
- [ ] **Step 3: Verify the token without printing secrets.** Fetch `/api/token`, then use `node -e` to print only booleans and numbers:
  - `kid` equals the env Key ID;
  - `iss` equals the env Team ID;
  - `exp - iat`;
  - whether an `origin` claim is present;
  - whether the signature verifies against `createPublicKey(readFileSync(APPLE_MUSIC_PRIVATE_KEY_PATH))`.

  Expected: `true true 2592000 false true`, and `cache-control: no-store`.
- [ ] **Step 4: Check the not-configured path.** Restart with `APPLE_MUSIC_PRIVATE_KEY_PATH=/nonexistent npx vite --port 5174 --strictPort`. Shell env wins over `.env.local` in `loadEnv`. Request the route again.
  Expected: `503`, with body `{"error":"not-configured"}`. Then restart normally.
- [ ] **Step 5: Gates and commit.** Run `npm run lint && npm run build`, both clean, then commit `feat(token): npm run dev serves /api/token from the local .p8`, adding `vite.config.ts`.

### Task 3: The client, fetching once with the fallback

**Files:**
- Create: `src/lib/tokenShape.ts`, `src/services/developerToken.ts`
- Modify:
  - `scripts/check-token.ts`: add checks.
  - `src/services/appleMusic.ts`: drop the `DEVELOPER_TOKEN` const. `configureMusicKit` awaits `getDeveloperToken()`, and its rejection propagates as before.
  - `src/services/demoTapes.ts`: drop the const. `fetchDemoTapes` awaits the token once, inside its `try`, so a rejection becomes `demo-unavailable`. `fetchChart(genre, token, signal)`.
  - `src/main.tsx`: `void getDeveloperToken().catch(() => {})` beside the other boot warms.
  - `src/vite-env.d.ts`: `VITE_APPLE_MUSIC_DEVELOPER_TOKEN?: string`.

**Interfaces:**
- Produces:
  - `isUsableToken(token: unknown, nowMs: number): token is string` in `src/lib/tokenShape.ts`, which has no imports and no `import.meta`. It requires a string of three base64url parts, each 16 or more characters, like MusicKit's own check. The payload must decode to JSON with a numeric `exp`, and `exp * 1000 > nowMs + 60_000`.
  - `TOKEN_FETCH_TIMEOUT_MS = 4000` and `getDeveloperToken(): Promise<string>` in `src/services/developerToken.ts`.
    - **The result is shared:** one module-level promise serves every caller. A rejection clears it, so the next call retries.
    - **The fetch:** `fetch('/api/token', { signal: AbortSignal.timeout(TOKEN_FETCH_TIMEOUT_MS) })`, then `res.ok`, then `.json().token`, which must pass `isUsableToken(…, Date.now())`.
    - **On any failure** it uses the baked `VITE_` token if that passes `isUsableToken`, and logs a DEV-only `console.info('[kassette] /api/token unavailable, using the baked VITE_ token')`. If neither works it rejects with `Error('no-developer-token')`.
    - **DEV-only switch `?token-fail=error|hang`:** `error` treats the fetch as failed. `hang` replaces the fetch with one that settles only when the timeout aborts it.

- [ ] **Step 1: Add the client checks** to `scripts/check-token.ts`, importing `'../src/lib/tokenShape.ts'`. Use a payload helper that builds `x.<base64url(json)>.y`, with `x` and `y` padded to 16 characters.
  - `check: usable token`: `exp = NOW/1000 + 3600` gives true. A real token minted in Task 1 gives true.
  - `check: expired or about to expire`: `exp = NOW/1000 - 1` and `exp = NOW/1000 + 30` both give false.
  - `check: html is not a token`: `'<!doctype html><html>…'`, `'not-a-jwt'`, `undefined`, `42` and a payload that isn't JSON all give false.
- [ ] **Step 2: Run them and see them fail**
  Run: `npm run check:token`
  Expected: FAIL, with `ERR_MODULE_NOT_FOUND` for `src/lib/tokenShape.ts`.
- [ ] **Step 3: Implement** `tokenShape.ts`, `developerToken.ts` and the four modified files.
- [ ] **Step 4: Gates**
  Run: `npm run check:token && npm run lint && npm run build`
  Expected: `ok 13 checks`, lint clean, build succeeds. Then run `grep -r "BEGIN PRIVATE KEY\|APPLE_MUSIC_PRIVATE" dist/`, which should print nothing.
- [ ] **Step 5: Browser checks on 5174, signed out** (built-in browser):
  - **`/?try`:** the demo tapes load. `read_network_requests` with `urlPattern: '/api/token'` shows exactly one request, with status 200. There is no fallback note in the console.
  - **`/` (the auth screen):** `MusicKit.getInstance().developerToken === (await (await fetch('/api/token')).json()).token` gives `true`. Print the boolean only.
  - **`/?try&token-fail=error`:** the fallback note appears once and the demo tapes still load.
  - **`/?try&token-fail=hang`:** the tapes load after about 4 s, and the fallback note appears.
- [ ] **Step 6: Commit**: `feat(token): the app fetches /api/token at boot, with the baked token as fallback`.

### Task 4: Docs

**Files:**
- Modify: `CLAUDE.md`:
  - **Environment Setup:** the `.env.local` lines for dev, the three Vercel vars, and the baked token's new role as fallback.
  - **New section "Self-renewing developer token":** the route, the 30-day tokens and caching, the origin lock and its off switch, sign-in surviving rotation (`music.<teamId>`), `npm run check:token`, and the `?token-fail` DEV switch.
  - **Project Structure:** add `api/token.ts`, `src/services/developerToken.ts`, `src/lib/tokenShape.ts` and `scripts/check-token.ts`.

- [ ] **Step 1:** Write the sections above.
- [ ] **Step 2:** Commit `docs: the self-renewing developer token`.

---

## Handoff to Benjamin (after the final review; each push or merge needs Benjamin's word)
1. **Signed-in check on 5173,** with the branch served there in a Terminal tab: still signed in, the library loads, a track plays.
2. **Vercel env vars,** for Production and Preview: `APPLE_MUSIC_PRIVATE_KEY` (the `.p8` contents, Sensitive, pasted by Benjamin), `APPLE_MUSIC_KEY_ID`, `APPLE_MUSIC_TEAM_ID`.
3. **Push the branch,** on Benjamin's OK. On the preview:
   - `/api/token` returns 200 JSON whose `origin` lists the preview URLs.
   - Sign-in, playback and try-it charts work.
   - If Apple rejects the locked token, set `APPLE_MUSIC_TOKEN_ORIGIN_LOCK=off`, redeploy, and check again.
   - If the function itself fails to load (a module-format error in the Vercel logs), rule on adding `api/tsconfig.json` with `module: ESNext`.
4. **Merge** `--no-ff` on Benjamin's word, then repeat step 3's checks on production, including that the production domain is in `origin`. Update the deployment memory: manual renewal is retired.
