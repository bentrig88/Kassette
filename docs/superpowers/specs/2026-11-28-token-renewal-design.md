# A developer token that renews itself: short design (2026-11-28)

## Intent
Kassette's MusicKit developer token is baked into the build (`VITE_APPLE_MUSIC_DEVELOPER_TOKEN`), and Apple caps a token at 6 months. When the September 2026 token lapsed, "Connect with Apple Music" silently broke until it was renewed by hand: regenerate it locally, paste it into Vercel, redeploy. The next renewal is due before 2027-05-26. After this change the site makes its own tokens, and nobody has to remember anything.

## Goals
- A Vercel function `GET /api/token` signs a fresh token with the private key (ES256, exactly as `generate-token.mjs` does) and returns it. The app fetches it at startup and uses it for MusicKit and for try-it mode's chart requests.
- **It never lapses.** Each token is valid for 30 days and Vercel's CDN keeps the response for a day, so a served token always has weeks left.
- **Local dev works the same way:** `npm run dev` serves `/api/token` too, signed with the `.p8` on the laptop.
- **The switch is safe:** the baked token stays as a fallback. Deploying before the key is in Vercel, or the function failing, leaves sign-in working as it does today.
- **Nobody gets signed out.** MusicKit stores the Apple Music sign-in under a key built from the token's Team ID (`storagePrefix = prefix + '.' + teamId`, checked in musickit.js v3), not from the token itself. A new token each day keeps everyone signed in.

## Non-goals
- No new dependencies (only `node:crypto`), no `vercel.json`, and no change to the sign-in flow, try-it mode or any UI.
- **Removing the baked token now.** It stays until production has run on the function for a while. A small follow-up then deletes `VITE_APPLE_MUSIC_DEVELOPER_TOKEN` from the code and from Vercel. If that never happens it lapses harmlessly on 2027-05-26, because the fetched token comes first.
- Retiring `generate-token.mjs`, which is still handy for one-off checks.

## Anti-goals
- **The private key reaching anywhere it shouldn't:** the browser bundle, a log, git, or this conversation. It lives only in Vercel's server-side env and in the gitignored `.p8`. Its env name has no `VITE_` prefix, so Vite never inlines it.
- **Slower startup.** The fetch starts at boot, alongside MusicKit's script. After the first visitor of the day, it is answered from the CDN.
- **A token problem that blanks the app.** Any error or timeout falls back to the baked token.

## Approaches (decided by Benjamin: A)
- **A. Mint on request, server-side (chosen).** The key lives in Vercel, and a small function signs tokens on demand, cached by the CDN. It never lapses, however long the site goes without a deploy.
- **B. Mint at build time.** Each deploy bakes in a fresh 6-month token. It still lapses 6 months after the last deploy, unless something redeploys on a schedule (a cron plus a deploy hook). That is more moving parts for the same result.
- **C. Keep renewing by hand, with a reminder.** No code, but this is exactly what broke in September.

## Design
- **`api/token.ts`:** a Vercel Node.js function in web-standard form, `export function GET(request: Request): Response`.
  - **Env vars:** `APPLE_MUSIC_PRIVATE_KEY` (the `.p8` contents; literal `\n` sequences are accepted), `APPLE_MUSIC_KEY_ID` and `APPLE_MUSIC_TEAM_ID`.
  - **The token:**
    - Header `{ alg: 'ES256', kid }`.
    - Claims `{ iss, iat, exp: iat + 30 days, origin? }`.
    - Signed with `createSign('SHA256')` and `dsaEncoding: 'ieee-p1363'`, then base64url-encoded.
  - **Success:** returns `{ token, expiresAt }` with `Cache-Control: public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800`.
  - **Errors** are sent with `no-store`:
    - missing env: 503 `{ error: 'not-configured' }`;
    - a signing failure: 500.
  - **One self-contained file.** It also exports the pure `mintDeveloperToken(config, now)` so dev can reuse it. It has no relative imports, because ESM functions on Vercel need file extensions on imports and a single file avoids that.
- **Origin lock, on by default:**
  - **What it does:** the token's `origin` claim lists the deployment's own sites, so a copied token is useless anywhere else.
    *Measured after launch (2026-11-28): Apple's catalog API returned 200 for the locked token from a foreign `Origin` too, so it doesn't enforce the claim there; the 30-day lifetime is what limits a copied token.*
  - **Which sites:** `https://` plus each of `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL` and `VERCEL_BRANCH_URL`, plus any listed in an optional comma-separated `APPLE_MUSIC_TOKEN_ORIGINS` (for extra custom domains).
  - **Built from Vercel's system env, not from the request.** The CDN-cached token is the same for every visitor, and a forged Host header can't steer it.
  - **Off switch:** `APPLE_MUSIC_TOKEN_ORIGIN_LOCK=off` drops the claim. Apple documents the claim as optional but recommended for web, forum reports about it are mixed, and today's token has none.
  - **Local dev tokens carry no origin claim,** because whether Apple accepts a loopback origin is undocumented.
- **Dev route:** a small dev-only Vite plugin in `vite.config.ts` (`configureServer`) answers `/api/token` using `mintDeveloperToken`.
  - It reads `APPLE_MUSIC_KEY_ID`, `APPLE_MUSIC_TEAM_ID` and `APPLE_MUSIC_PRIVATE_KEY_PATH` from `.env.local` via `loadEnv(mode, root, '')`. The path is absolute, so worktrees work.
  - If these aren't set, it answers 503 and the app falls back to the baked token, just as on Vercel.
- **Client, `src/services/developerToken.ts`:** `getDeveloperToken(): Promise<string>`, memoised.
  - It fetches `/api/token` with a 4 s timeout. It accepts the result only if it is JWT-shaped and its `exp` is still in the future, since MusicKit throws on an expired token.
  - Otherwise it uses the baked `VITE_` token. With neither, it rejects, which is today's missing-token path: the app shows the signed-out screen.
  - `main.tsx` calls it at boot to prefetch. `configureMusicKit` and `fetchChart` await it instead of reading the env constant.
  - In dev, a console note says when the fallback is in use.
- **Type checks:** `api/` joins `tsconfig.node.json`'s `include` (Node types), so `npm run build` checks it.

## Benjamin's one-time setup
In Vercel → Settings → Environment Variables, for both Production and Preview:
- `APPLE_MUSIC_PRIVATE_KEY`: the full contents of the `.p8` file, marked Sensitive. Benjamin pastes it in directly, so it never passes through Claude.
- `APPLE_MUSIC_KEY_ID` and `APPLE_MUSIC_TEAM_ID`: the values in `generate-token.mjs`.

Locally, Claude adds three lines to `.env.local`: the two IDs and the `.p8` path.

## Verification
1. `npm run lint` and `npm run build`.
2. **Locally on 5174, signed out:**
   - `/api/token` returns a token. Decoded, it has the right `iss` and `kid`, `exp` about 30 days out, and no origin claim.
   - Try-it charts load with it.
   - With the dev env lines removed, the app falls back to the baked token and still works.
3. **Signed in on 5173, with the branch served there:** Benjamin is still signed in after the switch, the library loads, and a track plays.
4. **On a Vercel preview** (after the env vars are added and Benjamin OKs the branch push):
   - The preview's `/api/token` lists the preview's origins.
   - Sign-in, playback and try-it charts all work there.
   - If Apple rejects the origin-locked token: set the lock off, redeploy, and check again.
5. **After the merge:** the same quick check on production.

## Left to the builder
The base64url helper, the plugin's internal structure, and the wording of error messages.
