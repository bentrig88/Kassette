# Try-it Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Visitors without Apple Music can try the full Kassette experience on 30-second previews of Apple's current genre charts, with a clear path to sign up.

**Architecture:** Demo tapes are fetched from Apple's chart API with the developer token (plain `fetch`, no MusicKit). A `PreviewPlayer` implements the slice of `MusicKit.MusicKitInstance` the deck uses and plays previews through one `<audio>` element and its own Web Audio graph (tape filter + analyser). `getMusicKitInstance()` returns it while the app is in preview mode, so the deck, queue and filter code run unchanged; App gains a `tryMode` flow around the existing screens.

**Tech Stack:** React 19 + TypeScript (`verbatimModuleSyntax`: use `import type`), Zustand v5, Web Audio API, Apple Music REST API, Vite.

**Spec:** `docs/superpowers/specs/2026-11-28-try-it-mode-design.md`

## Global Constraints
- Chart endpoint: `GET https://api.music.apple.com/v1/catalog/us/charts?types=songs&genre={id}&limit=50`, header `Authorization: Bearer ${import.meta.env.VITE_APPLE_MUSIC_DEVELOPER_TOKEN}`. Songs are at `results.songs[0].data` (verified 2026-11-28: 50 songs per genre, all with `attributes.previews[0].url`).
- Genre map (verified): Rock 21, Hip-Hop 18, Electronic 7, Reggae 24, Classical 5, Folk 10 (Singer/Songwriter), Jazz 11, Pop 14. Storefront `us`.
- Preview files: `audio-ssl.itunes.apple.com`, `Access-Control-Allow-Origin: *`; the `<audio>` element must have `crossOrigin = 'anonymous'`.
- Demo `Track.durationInMillis` = 30 000; demo tracks' `genreNames` drop the catch-all `"Music"`.
- Nothing in try mode may need `window.MusicKit` at runtime (`PlaybackStates`, `music.api`, `MusicKit.getInstance()`); page startup and `index.html` stay as they are.
- Signed-in behaviour must not change: MusicKit plays signed-in users' music; the simulated VU meter and the DOM-based filter chain stay for them.
- Copy (all proposals from the spec, use verbatim): sign-in button "Try it without an account"; loading "LOADING TODAY'S TOP SONGS" / "BUILDING YOUR KASSETTES"; pill "Connect Apple Music"; link "Get Apple Music" → `https://www.apple.com/apple-music/` (new tab); end card "Hear full songs from your own library" with Connect Apple Music / Get Apple Music / Keep listening; phone card "Kassette is made for a bigger screen. Open this link on your computer to try it." with Copy link / Get Apple Music; empty library "Your library has no music yet" / "Add songs or albums in Apple Music, then come back. Meanwhile, try the demo tapes." with Try the demo tapes / Get Apple Music / Sign out; LCD tag "PREVIEW".
- No test runner: every task's gate is `npm run lint` (no errors) + `npm run build` (exit 0) + the task's browser checks. One commit per task, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Browser checks run on a SIGNED-OUT origin: the worktree's dev server on port **5174** (port 5173 holds Benjamin's sign-in and is only used for his signed-in regression check). Before any console call that plays audio, click once anywhere on the page (sticky user activation).

## Review Focus
1. **First Play is silent or rejected in Safari/Chrome** (AudioContext or element not unlocked by a gesture): sound must start on the first Play click. Owned by Task 2 (`primePlayback()` runs synchronously at the top of every transport click handler; a rejected `element.play()` ends in `stopped`, never a latched Play button).
2. **One preview fails to load mid-tape** (404, network): the player skips to the next track instead of stalling. Owned by Task 2.
3. **Rapid input** (double Play, Next spam, Eject while loading): exactly one track plays and the final state matches the last action. Owned by Task 2.
4. **Charts fail or hang** (some genres, all genres, slow network): missing tapes are left out; all failing (or 10 s timeout) shows the demo error card with Retry and Connect. Owned by Task 4.
5. **A signed-in visitor opens `/?try`, or a try-mode visitor connects**: they land in their signed-in app, `?try` is gone from the URL, no demo flash and no preview audio left playing. Owned by Task 4 (+ Benjamin's 5173 check in Task 7).

---

### Task 1: Demo tapes from Apple's charts

**Files:**
- Create: `src/services/demoTapes.ts`, `src/dev/tryHooks.ts`
- Modify: `src/types/music.ts` (`Track`), `src/services/appleMusic.ts` (`fetchPreviewUrls`), `src/main.tsx` (DEV hook import)

**Interfaces:**
- Produces:
  - `Track.previewUrl?: string`
  - `CHART_GENRE_IDS: Record<Genre, string>`, `GET_APPLE_MUSIC_URL = 'https://www.apple.com/apple-music/'`, `PREVIEW_MS = 30_000`, `DEMO_TIMEOUT_MS = 10_000`
  - `chartSongToTrack(song: CatalogSong): Track | null` (null when the song has no preview)
  - `fetchDemoTapes(): Promise<{ cassettes: Cassette[]; tracks: Track[] }>`: 8 parallel requests; a failed/empty genre is skipped; throws `new Error('demo-unavailable')` if no tape was filled or after `DEMO_TIMEOUT_MS` (AbortController). Cassettes keep `buildCassettes`' shape `{ id: genre, genre, tracks, color: GENRE_COLORS[genre] }` in `GENRES` order; `tracks` is deduped by id (a song may sit on two tapes).
  - DEV only: `?demo-fail=all` or `?demo-fail=Pop,Jazz` makes those genres fail inside `fetchDemoTapes`.
  - `window.__kassetteTry` (DEV only, from `src/dev/tryHooks.ts`): `{ fetchDemoTapes }` (later tasks add members).

- [ ] **Step 1: Install dependencies in the worktree**
Run: `npm ci` → exit 0. (`.env.local` is already copied.)

- [ ] **Step 2: Implement `demoTapes.ts`, `Track.previewUrl` and the DEV hook**
`chartSongToTrack`: `id` = `catalogId` = song id; name/artist/album from attributes; `genreNames` minus `"Music"`; `artworkUrl` from `artwork.url`; `previewUrl` = `previews[0].url`; `durationInMillis = PREVIEW_MS`. `main.tsx`: inside the existing DEV branch logic, `if (import.meta.env.DEV) void import('./dev/tryHooks')` before the normal render.

- [ ] **Step 3: Answer preview lookups locally in `fetchPreviewUrls(tracks)`**
Tracks with `previewUrl` go straight into `urls` and `answered`; only the rest go to the catalog. If no track needs the network, return before calling `getMusicKitInstance()`.

- [ ] **Step 4: Gates**
Run: `npm run lint && npm run build` → no lint errors, build exit 0.

- [ ] **Step 5: Browser check (port 5174, signed out)**
Console: `r = await __kassetteTry.fetchDemoTapes(); [r.cassettes.length, r.cassettes.map(c => c.tracks.length), r.tracks.every(t => t.previewUrl && t.durationInMillis === 30000 && !t.genreNames.includes('Music'))]`
Expected: `[8, [50,50,50,50,50,50,50,50], true]`. With `?demo-fail=Pop,Jazz`: 6 cassettes, no Pop/Jazz. With `?demo-fail=all`: rejects with `demo-unavailable`.

- [ ] **Step 6: Commit** — `feat(try): demo tapes from Apple's genre charts`

---

### Task 2: The preview player

**Files:**
- Create: `src/services/previewPlayer.ts`, `src/lib/playbackStates.ts`, `src/lib/tapeQuality.ts`
- Modify: `src/services/appleMusic.ts`, `src/components/CassettePlayer.tsx`, `src/hooks/useAudioFilter.ts` (import `CUTOFF` from `lib/tapeQuality.ts`; behaviour unchanged), `src/dev/tryHooks.ts`

**Interfaces:**
- Consumes: `Track.previewUrl` (Task 1).
- Produces:
  - `lib/tapeQuality.ts`: `CUTOFF: Record<AudioQuality, { frequency: number; Q: number }>` (moved verbatim from `useAudioFilter.ts`).
  - `lib/playbackStates.ts`: `PLAYBACK_STATES` (none 0, loading 1, playing 2, paused 3, stopped 4, ended 5, seeking 6, waiting 8, stalled 9, completed 10) and `playbackStates()` returning `window.MusicKit?.PlaybackStates ?? PLAYBACK_STATES`.
  - `previewPlayer.ts`: `type PreviewItem = MusicKit.MediaItem & { previewUrl: string }`; `class PreviewPlayer implements MusicKit.MusicKitInstance` plus `readonly element: HTMLAudioElement`, `prime(): void`, `setQuality(q: AudioQuality): void`, `getAnalyser(): AnalyserNode | null`, `get filterFrequency(): number | null`; `getPreviewPlayer(): PreviewPlayer` (singleton; element created on first call, hidden, appended to `document.body`, `crossOrigin = 'anonymous'`, `preload = 'auto'`). `isAuthorized` is `false`; `authorize`, `unauthorize`, `changeToMediaAtIndex`, `skipToNextItem`, `skipToPreviousItem` are no-ops; `api.music()` rejects with `Error('no catalog API in try mode')`.
  - `appleMusic.ts`: `setPlayerMode(mode: 'musickit' | 'preview'): void`, `isPreviewMode(): boolean`, `registerPreviewItems(tracks: Track[]): void` (puts `PreviewItem`s in `rawItemCache`), `getPlaybackElement(): HTMLMediaElement | null` (preview element in preview mode, else `document.querySelector('audio')`), `primePlayback(): void` (calls `prime()` in preview mode, no-op otherwise). `getMusicKitInstance()` returns `getPreviewPlayer()` in preview mode; `loadCassetteQueue` uses `getMusicKitInstance()`.
  - `__kassetteTry` gains `player: getPreviewPlayer`, `setPlayerMode`, `registerPreviewItems`, `playQueueFrom`.

- [ ] **Step 1: Implement `PreviewPlayer` with these state rules** (events `playbackStateDidChange`, `nowPlayingItemDidChange`, listeners called with no arguments, like the deck expects):
  - `setQueue({ items })` stores items, `position = 0`, sets `element.src` to the first item's `previewUrl`, fires `nowPlayingItemDidChange`, state stays `stopped`; resolves with `queue`.
  - `play()` from stopped/completed → `loading`, then `playing` on the element's `playing` event; from paused → `playing`. A rejected `element.play()` → `stopped` (Review Focus 1).
  - `pause()` → `paused`; `stop()` → pause, `currentTime = 0`, `stopped`; element `waiting`/`stalled` → `waiting`.
  - Element `ended`: next item exists → advance `position`, set src, fire `nowPlayingItemDidChange`, then `loading` → `playing`; else → `completed`.
  - Element `error` → treat like `ended` (Review Focus 2).
  - A `loadToken` incremented by `setQueue` and `stop`; async continuations from an older token do nothing (Review Focus 3).
  - `currentPlaybackTime` = element time; `currentPlaybackDuration` = element duration (0 until known); `volume` maps to `element.volume`; `seekToTime(t)` sets `element.currentTime`.
  - `prime()` (synchronous): on first call builds `AudioContext` → `createMediaElementSource(element)` → lowpass `BiquadFilterNode` (`CUTOFF[quality]`) → destination, and source → `AnalyserNode` (`fftSize 256`, `smoothingTimeConstant 0.6`); on every call resumes a suspended context.

- [ ] **Step 2: Route the deck through it**
`CassettePlayer`: `MusicKit.PlaybackStates` → `playbackStates()`; `getAudioEl()` → `getPlaybackElement()`; call `primePlayback()` as the first synchronous statement of `handlePlay`, `handlePause`, `handleNextTrack`, `handlePrevTrack`.

- [ ] **Step 3: Gates** — `npm run lint && npm run build` → clean.

- [ ] **Step 4: Browser check (5174, signed out; click the page first)**
```js
const { tracks } = await __kassetteTry.fetchDemoTapes()
const t = tracks.slice(0, 3); t[0] = { ...t[0], id: 'bad', previewUrl: 'https://audio-ssl.itunes.apple.com/nope.m4a' }
__kassetteTry.setPlayerMode('preview'); __kassetteTry.registerPreviewItems(t)
const p = __kassetteTry.player(), log = []
p.addEventListener('playbackStateDidChange', () => log.push(p.playbackState))
p.addEventListener('nowPlayingItemDidChange', () => log.push('np:' + p.nowPlayingItem?.id))
p.prime(); await __kassetteTry.playQueueFrom(t, 0)
```
After 4 s: `p.nowPlayingItem.id === t[1].id`, `p.playbackState === 2`, `p.currentPlaybackDuration` between 29 and 31 (Review Focus 2).
Then `p.seekToTime(29.5)`; after 2 s: last `np:` entry is `t[2].id`, state 2. `p.pause()` → 3; `p.play()` → 2; `p.seekToTime(29.5)`; after 2 s state is 10 (completed).
Rapid input: `for (let i = 0; i < 5; i++) __kassetteTry.playQueueFrom(t.slice(1), 0)`; after 3 s exactly one `playing`, `p.element.src === t[1].previewUrl`, `p.queue.items.length === 2` (Review Focus 3).
Rejected play (Review Focus 1): in a fresh tab WITHOUT clicking first, run the setup lines and `await __kassetteTry.playQueueFrom(t.slice(1), 0)`; if the browser blocks it, the state ends at 4 (stopped), never stuck at 1; if it plays, note that the pane grants autoplay and leave this to the Safari check in Task 7.

- [ ] **Step 5: Commit** — `feat(try): preview player behind the MusicKit interface`

---

### Task 3: Real tape effects in try mode

**Files:**
- Modify: `src/hooks/useAudioFilter.ts`, `src/hooks/useVUMeter.ts`, `src/components/CassettePlayer.tsx`

**Interfaces:**
- Consumes: `isPreviewMode()`, `getPreviewPlayer()` (Task 2).
- Produces: `useVUMeter(isPlaying: boolean, getAnalyser?: () => AnalyserNode | null): number[]` (12 values, 0–1).

- [ ] **Step 1: Filter** — `useAudioFilter(quality, isPlaying)`: in preview mode call `getPreviewPlayer().setQuality(quality)` whenever quality changes and skip building the DOM chain; otherwise unchanged.
- [ ] **Step 2: VU meter** — with a `getAnalyser` that returns a node, bars come from `getByteFrequencyData`: 12 log-spaced bands from ~60 Hz to ~16 kHz, each the band's mean / 255 × 1.4, clamped to 1, updated at most every 50 ms; the existing fall-to-zero on stop stays. Without one (signed in), the simulation is unchanged. `CassettePlayer` passes `isPreviewMode() ? () => getPreviewPlayer().getAnalyser() : undefined`.
- [ ] **Step 3: Gates** — `npm run lint && npm run build` → clean.
- [ ] **Step 4: Browser check (5174)** — with a preview playing (Task 2 snippet): `a = __kassetteTry.player().getAnalyser(); d = new Uint8Array(a.frequencyBinCount); a.getByteFrequencyData(d); d.reduce((x, y) => x + y, 0) > 0` → `true`. After Task 4 is wired, re-check in the deck: switching LO/MID/HI sets `__kassetteTry.player().filterFrequency` to 1800 / 5500 / 20000.
- [ ] **Step 5: Commit** — `feat(try): real tape filter and VU meter on previews`

---

### Task 4: Try mode in the app (entry, loading, Connect)

**Files:**
- Modify: `src/store/musicStore.ts`, `src/services/appleMusic.ts`, `src/components/AuthScreen.tsx`, `src/components/LoadingScreen.tsx`, `src/App.tsx`, `src/index.css`

**Interfaces:**
- Consumes: `fetchDemoTapes`, `GET_APPLE_MUSIC_URL` (Task 1); `setPlayerMode`, `registerPreviewItems`, `getPreviewPlayer` (Task 2).
- Produces:
  - `musicStore`: `tryMode: boolean`, `setTryMode(v: boolean)`.
  - `appleMusic.ts`: `connectAppleMusic(): Promise<void>`: the body of today's `AuthScreen.handleConnect` (centred popup wrapper, `configureMusicKit`, `authorize`), then removes `try` from the URL (`history.replaceState`) and reloads. Throws on failure; callers show the error.
  - `AuthScreen` prop `onTry: () => void`; `LoadingScreen` prop `variant?: 'library' | 'demo'` (default `'library'`).
  - `App`: `startTryMode(): Promise<void>` (used by Task 6 too).

- [ ] **Step 1: Store + connect helper** — add `tryMode`; move the connect flow into `connectAppleMusic()`; `AuthScreen.handleConnect` calls it and keeps its `connecting`/`error` state.
- [ ] **Step 2: Entry** — `AuthScreen` renders a `.auth-try-button` "Try it without an account" under the connect button (quiet text-style, in the base stage only), calling `onTry`. `App`: `introDone` starts `true` when the URL has `try`. On mount, after the `configureMusicKit()` attempt: if authorized → normal path and strip `try` from the URL; else if the URL has `try` → `startTryMode()`. A thrown/missing MusicKit counts as signed out.
- [ ] **Step 3: `startTryMode()`** — `setPlayerMode('preview')`, `setTryMode(true)`, reset `loadingComplete`/`error`, `setLoading(true)`; when signed out, add `try` to the URL (`history.replaceState`); `fetchDemoTapes()` → `registerPreviewItems(tracks)`, `setCassettes`, `setAllTracks`, `setTracksSoFar(tracks)`, `setLoadingProgress(100)`; on error set a demo error. While loading, `LoadingScreen` shows with `variant="demo"` (heading "LOADING TODAY'S TOP SONGS" / "BUILDING YOUR KASSETTES"). The player renders when `(isAuthenticated || tryMode) && cassettes.length > 0`; `LoadingScreen` when `(isAuthenticated || tryMode) && !error && !loadingComplete`.
- [ ] **Step 4: Demo error card** — reuse the existing `.loading-screen`/`.loading-card` markup: "Couldn't load the demo tapes" with **Retry** (`startTryMode`) and **Connect Apple Music** (`connectAppleMusic`).
- [ ] **Step 5: Top-right controls** — when `tryMode && !isAuthenticated`: the floating pill reads "Connect Apple Music" (`connectAppleMusic`) and a small `.try-getam-link` "Get Apple Music" (`GET_APPLE_MUSIC_URL`, `target="_blank" rel="noopener"`) sits beside it; otherwise "Sign out" as today.
- [ ] **Step 6: Gates** — `npm run lint && npm run build` → clean.
- [ ] **Step 7: Browser check (5174, signed out)**
  - Sign-in screen shows "Try it without an account"; click → loading screen with the demo heading → carousel with 8 tapes; URL has `?try`; no Apple sign-in popup.
  - Reload → straight back into try mode, no intro loader.
  - Insert Pop, Play → NOW shows a chart song, the clock runs to 0:30, NEXT shows the next song; Stop, Pause, Next/Prev, FF, Rewind, Eject all behave; filters unlock within ~10 s and re-order upcoming tracks; the subgenre picker lists real genres.
  - Pill reads "Connect Apple Music"; "Get Apple Music" opens `https://www.apple.com/apple-music/` in a new tab.
  - Network panel: no request to `api.music.apple.com/v1/me/…` and none to `/v1/catalog/us/songs` (previews come from the charts).
  - Review Focus 4: `/?try&demo-fail=Pop,Jazz` → 6 tapes; `/?try&demo-fail=all` → demo error card; Retry without the flag (edit URL) works.
  - Review Focus 5 (code check here, live check by Benjamin in Task 7): with `isAuthorized()` true, `/?try` never calls `startTryMode` and the URL loses `try`.
- [ ] **Step 8: Commit** — `feat(try): try-it entry, demo loading and Connect pill`

---

### Task 5: PREVIEW tag and end-of-tape card

**Files:**
- Create: `src/components/TryCard.tsx`
- Modify: `src/store/playerStore.ts`, `src/components/CassettePlayer.tsx`, `src/components/TrackScreen.tsx`, `src/components/TrackDisplay.tsx`, `src/App.tsx`, `src/index.css`, `src/dev/tryHooks.ts`

**Interfaces:**
- Consumes: `isPreviewMode()` (Task 2), `connectAppleMusic`, `tryMode` (Task 4), `GET_APPLE_MUSIC_URL` (Task 1).
- Produces:
  - `TryCard({ title, body, actions, onClose }: { title: string; body: string; actions: TryCardAction[]; onClose?: () => void })`, `type TryCardAction = { label: string; onClick?: () => void; href?: string; primary?: boolean }` (`href` renders a new-tab link). Used again in Task 6.
  - `playerStore`: `tapeEnded: boolean`, `setTapeEnded(v: boolean)`; `insertCassette` and `ejectCassette` reset it to `false`.
  - `TrackScreen` prop `tag?: string`, rendered as `.np-screen-tag` in the NOW header next to the time, Kode Mono, LCD colours.
  - `__kassetteTry.jumpToEnd()`: plays the inserted tape's last track from 28 s.

- [ ] **Step 1: PREVIEW tag** — `TrackDisplay` passes `tag="PREVIEW"` when `isPreviewMode()`.
- [ ] **Step 2: End of tape** — in `CassettePlayer`'s `completed` handler, when there is no next track and `isPreviewMode()`, `setTapeEnded(true)`. `App` renders `TryCard` over the player when `tryMode && !isAuthenticated && tapeEnded`: title "Hear full songs from your own library", body "Kassette turns your Apple Music library into tapes.", actions Connect Apple Music (primary) / Get Apple Music (href) / Keep listening (`setTapeEnded(false)`).
- [ ] **Step 3: Gates** — `npm run lint && npm run build` → clean.
- [ ] **Step 4: Browser check (5174)** — in try mode with a tape inserted: LCD shows PREVIEW; `__kassetteTry.jumpToEnd()` → after ~3 s the card appears; Keep listening closes it; ejecting and inserting another tape never shows a stale card.
- [ ] **Step 5: Commit** — `feat(try): PREVIEW tag and end-of-tape sign-up card`

---

### Task 6: Phones, empty libraries and the signed-in demo

**Files:**
- Create: `src/lib/device.ts`
- Modify: `src/App.tsx`, `src/index.css`

**Interfaces:**
- Consumes: `TryCard` (Task 5), `startTryMode`, `connectAppleMusic` (Task 4), `getPreviewPlayer`, `setPlayerMode` (Task 2).
- Produces: `isPhone(): boolean` = `matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 768`.

- [ ] **Step 1: Phone card** — `startTryMode()` first checks `isPhone()`; if true it shows a full-screen `TryCard` instead (title "Kassette is made for a bigger screen.", body "Open this link on your computer to try it.", actions **Copy link** (copies `${location.origin}/?try`, label turns "Copied") and **Get Apple Music**). Applies to the sign-in button and to `/?try`.
- [ ] **Step 2: Empty library** — the existing signed-in "No cassettes to show" branch becomes a `TryCard`: "Your library has no music yet" / "Add songs or albums in Apple Music, then come back. Meanwhile, try the demo tapes." with **Try the demo tapes** (primary, `startTryMode`), **Get Apple Music**, **Sign out**. DEV only: `?force-empty` makes the signed-in library load yield zero cassettes.
- [ ] **Step 3: Library error** — the existing "Something went wrong" card keeps **Try again** and adds **Try the demo tapes** and **Get Apple Music**. DEV only: `?force-library-error` makes the library load throw.
- [ ] **Step 4: Signed-in demo** — `startTryMode()` while authenticated leaves the URL alone; the pill stays "Sign out"; the end card never shows (Task 5 condition). `handleSignOut` also stops the preview player, `setPlayerMode('musickit')` and `setTryMode(false)`.
- [ ] **Step 5: Gates** — `npm run lint && npm run build` → clean.
- [ ] **Step 6: Browser check (5174)** — `resize_window` preset mobile, reload: the sign-in button and `/?try` both show the phone card; Copy link changes to "Copied". Back to desktop preset: normal try mode. (`?force-empty` / `?force-library-error` need a signed-in origin: Benjamin's checklist in Task 7.)
- [ ] **Step 7: Commit** — `feat(try): phone card, empty-library screen, demo for signed-in users`

---

### Task 7: Docs, final gates and hand-over

**Files:**
- Modify: `CLAUDE.md` (Project Structure entries for `demoTapes.ts`, `previewPlayer.ts`, `lib/playbackStates.ts`, `lib/tapeQuality.ts`, `lib/device.ts`, `TryCard.tsx`, `dev/tryHooks.ts`; a new "Try-it mode" section summarising the spec's decisions, the state rules and the DEV flags)

- [ ] **Step 1: Write the CLAUDE.md section and structure entries.**
- [ ] **Step 2: Gates** — `npm run lint && npm run build` → clean; `git status` shows only intended files.
- [ ] **Step 3: Whole-branch review** against the spec (fresh reviewer).
- [ ] **Step 4: Commit** — `docs: try-it mode`
- [ ] **Step 5: Hand-over to Benjamin** — switch 5173 to the branch for his signed-in regression check (his library plays exactly as before; `?force-empty` and `?force-library-error` show the new cards; Try the demo tapes works signed in; Sign out returns to the sign-in screen; `/?try` while signed in opens his library). Ask before pushing the branch for a Vercel preview (real-network check of charts, previews and images; desktop Safari check of Review Focus 1; DevTools request-blocking of `js-cdn.music.apple.com` to confirm try mode works without MusicKit's script). Merge only on his word.
