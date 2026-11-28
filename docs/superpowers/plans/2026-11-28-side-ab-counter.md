# Side A / Side B + Tape Counter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each tape plays in 45-minute sides measured along the mixtape; at a side's end the deck stops with a clunk and PLAY (or AUTO-REV) flips the tape in the bay, and a 000–999 counter in the deck's bottom-right corner follows the position on the side.

**Architecture:** Pure side math (`src/lib/tapeSide.ts`, Node-checkable) decides each side's last queue index, the position on the side and the counter reading. `playerStore` holds a small side state; `CassettePlayer` clips every MusicKit window at the side's last song, turns "no next song on this side" into the end of the side, and runs the flip. The LCD gets an end-of-side state, a new `TapeCounter` sits in the corner, and `BayTape3D` turns the tape over and maps its packs per side.

**Tech Stack:** React 19 + TypeScript (`verbatimModuleSyntax`: `import type`), Zustand v5 (`persist`), Framer Motion (door), three.js / R3F (bay tape), Node `--experimental-strip-types` for checks.

**Spec:** `docs/superpowers/specs/2026-11-28-side-ab-counter-design.md`

## Global Constraints
- Side length `SIDE_MS = 45 * 60 * 1000` signed in; try-it mode `demoSideMs(tape) = ceil(n / 2) × longest track` (exactly two sides). DEV only: `?side-ms=<ms>` overrides both (for quick checks).
- A side never cuts a song; a song longer than the side gets a side to itself. Position = lengths of the side's songs before the current one + time into it (clamped to its length). Tracks whose `durationInMillis` is not a positive finite number count as `FALLBACK_TRACK_MS = 210_000`.
- Counter: `counterUnits(f) = 700 × (√(PACK_MIN² + f·(PACK_MAX² − PACK_MIN²)) − PACK_MIN) / (PACK_MAX − PACK_MIN)` with `PACK_MIN = 9.2`, `PACK_MAX = 19.5` (the 3D packs' radii, so counter and packs agree); reading = `floor(counterUnits(pos/sideMs) − counterUnits(mark/sideMs) + 1e-6)` wrapped to 0–999, shown as 3 digits.
- MusicKit is only ever handed 20-song windows, never past the side's last song. `setQueue` then `play()`, never `stop()` in between.
- Flip timing (ms from PLAY): door opens 0 (0.35 s, door sound) → side switches + tape turns 350 (0.5 s) → door closes 850 (0.35 s, insert sound) → new side starts 1200. Other transport buttons, keyboard arrows and media keys are ignored while flipping.
- Sounds: end-of-side clunk = `playEject()`; flip = `playDoorOpen()` then `playTapeInsert()`; RESET / AUTO-REV press = `playReg()`. No new assets.
- Counter corner (deck px): screen 120 × 34.3 at left 688, top 465, `#231e1e`, radius 4, inset shadow `0 1px 2px rgba(0,0,0,.6)`; `SIDE` 7 px dim (`rgba(255,255,255,.6)`, letter-spacing 1px) above the letter 15 px; 3 digit cells Kode Mono 700 17 px, 13 px wide, line-height 22 px, background `linear-gradient(#141010, #2c2525 50%, #141010)`, radius 2, gap 2; labels row at top 449, 120 wide, `justify-content: space-between`, Kode Mono 700 9 px black, letter-spacing .5px: `RESET` left, `AUTO-REV` + 5 px LED right (on `#ff2a3a` + `0 0 4px #ff2a3a` glow, off `#5b1015`).
- LCD end state copy: NOW header `SIDE A` / `END`, title `END OF SIDE A`, blinking `PRESS PLAY TO FLIP` (hidden while flipping); NEXT header `NEXT · SIDE B` (also on the side's last song).
- Persisted store `kassette-player` → `version: 3`, partialize `volume`, `filters`, `autoReverse` (default `false`).
- Pure modules checked by Node (`src/lib/tapeSide.ts`, `src/lib/playerPersist.ts`) import nothing but types defined in themselves — `tsconfig.node.json` type-checks whatever they import, and it has no DOM / MusicKit types.
- Gates per task: `npm run lint` (no errors), `npm run build` (exit 0), `npm run check:side` (all pass) once it exists, plus the task's browser checks. One commit per task, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Browser checks run signed out on the worktree's dev server, port **5174** (`npm run dev -- --port 5174 --strictPort`, in a Terminal panel tab), in try-it mode: `http://localhost:5174/?try&side-ms=90000` (3 previews a side). Click once on the page before console calls that play audio. Port 5173 holds Benjamin's sign-in; it serves this branch only for his check in Task 6.

## Review Focus
1. **F.F or REWIND held when the side's last song ends:** the end must release them (rate back to 1, rewind SFX stopped, audio unmuted), so side B plays at normal speed and audible. Task 2 (endSide calls `stopFF()` + `cancelRewind()`; browser check).
2. **A filter re-sort during the side's last song while playing:** MusicKit's stale window must not play past the side's end; the next boundary ends the side instead. Task 2 (stale re-sync branch; browser check).
3. **Changing filters in the end state:** the side stays ended, and only the NEXT · SIDE B song changes — including after the mixtape ran out (restart queue re-sorted, subgenre kept). Task 4 (`applyAll` ended branches; browser check).
4. **Double PLAY, EJECT or arrows during the flip:** exactly one flip, nothing else happens, and unmounting mid-flip leaves no timers. Task 4 (`flipping` guard + timer cleanup; browser check).
5. **Tracks with a missing / zero length, a song longer than the side, a one-track tape:** sides still end, the long song gets its own side, a one-track demo still flips. Task 1 (checks).

---

### Task 1: Side math + checks

**Files:**
- Create: `src/lib/tapeSide.ts`, `src/lib/playerPersist.ts`, `scripts/check-side.ts`
- Modify: `package.json` (script `"check:side": "node --experimental-strip-types scripts/check-side.ts"`), `src/components/tape3d/TapeModel.tsx` (import `PACK_MIN` / `PACK_MAX` from `lib/tapeSide.ts` instead of its local consts)

**Interfaces:**
- Produces (`src/lib/tapeSide.ts`, no imports; `type Timed = { durationInMillis: number }`):
  - `SIDE_MS`, `FALLBACK_TRACK_MS`, `PACK_MIN`, `PACK_MAX`, `COUNTER_FULL = 700`, `WINDOW = 20`, `FLIP = { doorS: 0.35, turnAtMs: 350, turnS: 0.5, closeAtMs: 850, startAtMs: 1200 }`
  - `type Side = 'A' | 'B'`; `otherSide(s: Side): Side`
  - `trackMs(t: Timed): number`
  - `sideEndIndex(tracks: readonly Timed[], start: number, sideMs: number): number` — last index of the side starting at `start` (≥ `start` when `start` is in range), `-1` when `start >= tracks.length`
  - `sidePositionMs(tracks: readonly Timed[], start: number, index: number, timeMs: number): number` (`timeMs = Infinity` → end of `index`)
  - `demoSideMs(tracks: readonly Timed[]): number`
  - `counterUnits(fraction: number): number`; `counterReading(posMs: number, markMs: number, sideMs: number): number` (integer 0–999)
  - `windowBounds(start: number, sideEnd: number, size?: number): [number, number]` — `[start, min(start + size, sideEnd + 1))`
  - `remapSideStart(oldQ: readonly {id: string}[], oldStart: number, oldCur: number, newQ: readonly {id: string}[], newCur: number): number` — first index ≤ `newCur` in `newQ` whose id is in `oldQ[oldStart..oldCur]`, else `newCur`
  - `freshQueue<T extends { genreNames: string[] }>(pool: T[], subgenres: string[], sort: (c: T[]) => T[]): T[]` — pool filtered to tracks sharing any selected subgenre (all when none selected), then sorted
- Produces (`src/lib/playerPersist.ts`): `PLAYER_PERSIST_VERSION = 3`; `type PersistedPlayer = { volume: number; filters: { tempo: number | null; energy: number | null; mood: number | null }; autoReverse: boolean }`; `migratePlayer(persisted: unknown, version: number): PersistedPlayer` — v2 keeps volume + filters; v0/v1 keep volume, filters all null; always `autoReverse: false`; missing volume → 0.8.

- [ ] **Step 1: Write `scripts/check-side.ts`** (same `check(name, fn)` harness as `scripts/check-token.ts`; `const song = (min: number) => ({ id: String(Math.random()), durationInMillis: min * 60_000, genreNames: [] as string[] })`)
```ts
check('15 × 3:00 fill a side exactly', () => { const q = Array.from({ length: 20 }, () => song(3)); assert.equal(sideEndIndex(q, 0, SIDE_MS), 14); assert.equal(sideEndIndex(q, 15, SIDE_MS), 19) })
check('a song that would overflow starts the next side', () => assert.equal(sideEndIndex([song(20), song(20), song(10)], 0, SIDE_MS), 1))
check('a song longer than a side gets its own side', () => { const q = [song(50), song(3)]; assert.equal(sideEndIndex(q, 0, SIDE_MS), 0); assert.equal(sideEndIndex([song(10), song(50)], 0, SIDE_MS), 0) })
check('the queue runs out mid-side', () => { assert.equal(sideEndIndex([song(3), song(3)], 0, SIDE_MS), 1); assert.equal(sideEndIndex([song(3)], 1, SIDE_MS), -1) })
check('a re-sort recomputes the end', () => { const head = [song(10), song(10)]; assert.equal(sideEndIndex([...head, song(30)], 0, SIDE_MS), 1); assert.equal(sideEndIndex([...head, song(20)], 0, SIDE_MS), 2) })
check('missing lengths count as 3:30', () => { assert.equal(trackMs({ durationInMillis: 0 }), FALLBACK_TRACK_MS); assert.equal(trackMs({ durationInMillis: NaN }), FALLBACK_TRACK_MS); assert.equal(sideEndIndex(Array.from({ length: 20 }, () => ({ durationInMillis: 0 })), 0, SIDE_MS), 11) })
check('position: NEXT uses tape, time clamps to the song', () => { const q = [song(3), song(4), song(5)]; assert.equal(sidePositionMs(q, 0, 0, 30_000), 30_000); assert.equal(sidePositionMs(q, 0, 1, 0), 180_000); assert.equal(sidePositionMs(q, 0, 1, 999_999), 420_000); assert.equal(sidePositionMs(q, 1, 2, 0), 240_000); assert.equal(sidePositionMs(q, 0, 2, Infinity), 720_000) })
check('demo side: exactly two sides', () => { for (const n of [1, 2, 49, 50, 51]) { const q = Array.from({ length: n }, () => ({ durationInMillis: 30_000 })); const ms = demoSideMs(q); const a = sideEndIndex(q, 0, ms); const b = sideEndIndex(q, a + 1, ms); assert.equal(n === 1 ? a : b, n - 1, `n=${n}`) } assert.equal(demoSideMs(Array.from({ length: 51 }, () => ({ durationInMillis: 30_000 }))), 780_000) })
check('counter: 000 → ~700, faster at the start, monotonic', () => { assert.equal(counterUnits(0), 0); assert.ok(Math.abs(counterUnits(1) - 700) < 1e-6); assert.ok(counterUnits(0.5) > 400 && counterUnits(0.5) < 420); for (let f = 0; f < 1; f += 0.01) assert.ok(counterUnits(f + 0.01) > counterUnits(f)) })
check('counter reading: reset mark and wrap', () => { assert.equal(counterReading(0, 0, SIDE_MS), 0); assert.equal(counterReading(SIDE_MS, 0, SIDE_MS), 700); assert.equal(counterReading(600_000, 600_000, SIDE_MS), 0); assert.equal(counterReading(500_000, 600_000, SIDE_MS), 999 - Math.floor(counterUnits(600_000 / SIDE_MS) - counterUnits(500_000 / SIDE_MS))) })
check('windows never cross the side end', () => { assert.deepEqual(windowBounds(0, 14), [0, 15]); assert.deepEqual(windowBounds(0, 40), [0, 20]); assert.deepEqual(windowBounds(14, 14), [14, 15]); assert.deepEqual(windowBounds(15, 14), [15, 15]) })
check('side start follows a re-sort that drops unheard history', () => { const ids = (s: string) => s.split('').map((id) => ({ id })); assert.equal(remapSideStart(ids('abcdef'), 2, 4, ids('acdeXY'), 3), 1); assert.equal(remapSideStart(ids('abcdef'), 2, 4, ids('abeXY'), 2), 2); assert.equal(remapSideStart(ids('abc'), 0, 0, ids('aXY'), 0), 0) })
check('fresh queue keeps the subgenre selection', () => { const t = (id: string, g: string) => ({ id, genreNames: [g] }); const pool = [t('1', 'Rock'), t('2', 'Pop'), t('3', 'Rock')]; assert.deepEqual(freshQueue(pool, ['Rock'], (c) => [...c].reverse()).map((x) => x.id), ['3', '1']); assert.equal(freshQueue(pool, [], (c) => c).length, 3) })
check('store migration', () => { const f = { tempo: 40, energy: null, mood: 70 }; assert.deepEqual(migratePlayer({ volume: 0.5, filters: f }, 2), { volume: 0.5, filters: f, autoReverse: false }); assert.deepEqual(migratePlayer({ volume: 0.3, tempo: 55 }, 1), { volume: 0.3, filters: { tempo: null, energy: null, mood: null }, autoReverse: false }); assert.equal(migratePlayer(null, 0).volume, 0.8) })
```
Imports: `../src/lib/tapeSide.ts`, `../src/lib/playerPersist.ts`. Exit code 1 on any failure (as check-token does).

- [ ] **Step 2: Run it — RED**
Run: `npm run check:side` → fails to import (`tapeSide.ts` / `playerPersist.ts` don't exist).

- [ ] **Step 3: Implement both modules**, and switch `TapeModel.tsx` to the shared `PACK_MIN` / `PACK_MAX`.

- [ ] **Step 4: Run it — GREEN, then the gates**
Run: `npm run check:side && npm run lint && npm run build` → all checks pass, no lint errors, build exit 0.

- [ ] **Step 5: Commit** — `feat(side): side math, counter curve and store migration (checked)`

---

### Task 2: Side state + the end of a side

**Files:**
- Modify: `src/store/playerStore.ts`, `src/services/appleMusic.ts` (`playQueueFrom`, `queueWindowIds`), `src/dev/tryHooks.ts` (`jumpToEnd` plays the SIDE's last song from 0:28: `playQueueFrom(q, end, end)` with `end = sideEndOf(s)`), `src/components/CassetteCarousel.tsx` (`handleInsert`), `src/components/CassettePlayer.tsx`, `src/components/PlaylistController.tsx` (`applyAll`), `src/components/TrackScreen.tsx`, `src/components/TrackDisplay.tsx`, `src/index.css`

**Interfaces:**
- Consumes: Task 1's exports.
- Produces (`playerStore`):
  - Fields: `side: Side` ('A'), `sideMs: number` (SIDE_MS), `sideStart: number` (0), `sideEnded: boolean`, `endedPosMs: number` (frozen position while ended), `counterMarkMs: number`, `flipping: boolean`, `restartBase: Track[] | null`, `restartQueue: Track[] | null`, `autoReverse: boolean` (persisted), `insertSeq: number` (+1 per insert).
  - Actions: `setSide(patch: Partial<SideState>)` (`SideState` = the side fields above minus `autoReverse` / `insertSeq`), `setAutoReverse(on: boolean)`, `restartMixtape(base: Track[], queue: Track[])` (sets `baseQueue`, `queuedTracks`, `currentTrackIndex: 0`, `playedIds: new Set()`, `sideStart: 0`, `restartBase/restartQueue: null`); `insertCassette(cassette, sideMs: number)` and `ejectCassette()` reset every side field (eject keeps `sideMs`).
  - Selectors (exported functions of `PlayerState`): `deckQueue(s)` (queuedTracks, else the cassette's tracks), `sideEndOf(s) = sideEndIndex(deckQueue(s), s.sideStart, s.sideMs)`, `sidePositionOf(s)` = `s.endedPosMs` while ended, else `sidePositionMs(deckQueue(s), s.sideStart, s.currentTrackIndex, s.currentTime * 1000)`.
  - persist: `version: PLAYER_PERSIST_VERSION`, `migrate: migratePlayer`, partialize adds `autoReverse`.
- Produces (`appleMusic.ts`): `playQueueFrom(tracks, startIndex, sideEnd = Infinity)` and `queueWindowIds(tracks, startIndex, sideEnd = Infinity)` slice with `windowBounds`.
- Produces (`TrackScreen`): props `nextLabel?: string` (default `NEXT`), `ended?: { side: Side; prompt: boolean }`.
- Produces (`CassettePlayer`, internal): `endSide(opts: { stopMusic: boolean })`, `cancelRewind()` (the hard-cancel block from `handleEject`, factored out); both reachable from the MusicKit event closure through refs.

- [ ] **Step 1: Store + insert.** Add the fields, actions, selectors and persist change above. `CassetteCarousel.handleInsert` passes `sideMs = DEV ?side-ms (> 0) ?? (isPreviewMode() ? demoSideMs(cassette.tracks) : SIDE_MS)`.

- [ ] **Step 2: Clip every window at the side's end.** Every `playQueueFrom` in `CassettePlayer` passes `sideEndOf(getState())`; the `queueDirty` re-sync compares against `queueWindowIds(q, intendedIdx, sideEndOf(...))`.

- [ ] **Step 3: `endSide`.** Ignored if already ended or flipping. In order: `stopFF()`, `cancelRewind()`; if `stopMusic`, `music.stop()`; `setPendingPlay(false)`; `setSide({ sideEnded: true, endedPosMs: sidePositionMs(q, sideStart, sideEndOf(s), Infinity) })`; `playEject()`. (Task 4 adds the restart decision and auto-reverse here.)

- [ ] **Step 4: Route the transport through the side.**
  - `completed`: `nextIdx <= sideEndOf(s)` → next window; else `endSide({ stopMusic: false })`. (The old preview-mode `setTapeEnded` branch moves into Task 4.)
  - NEXT: ignored while ended; `nextIdx > sideEnd` → `endSide({ stopMusic: true })`.
  - PREV: `prevIdx < sideStart` → `seekToTime(0)` (never the previous side). While ended (a pending restart leaves the queue untouched, so this works then too): `setSide({ sideEnded: false, restartBase: null, restartQueue: null })`, `setTapeEnded(false)`, replay the current (last) song via `playQueueFrom(q, cur, sideEndOf(s))`.
  - `onNowPlayingChange` with `queueDirty`: `intendedIdx > sideEndOf(s)` → `endSide({ stopMusic: true })` and return.
  - PLAY while ended: no-op for now (Task 4 flips).

- [ ] **Step 5: Keep `sideStart` right through re-sorts** — in `applyAll`, set `sideStart: rebuiltNow ? 0 : remapSideStart(old queue, s.sideStart, s.currentTrackIndex, queue, idx)` together with the new queue and index; pass `keepNow: opts.keepNow || s.sideEnded`.

- [ ] **Step 6: LCD end state.** `TrackScreen`: `ended` → NOW header `SIDE A` + `END`, title `END OF SIDE A`, artist line `PRESS PLAY TO FLIP` with class `np-screen-blink` when `prompt` (CSS: `animation: np-blink 1.1s steps(2, start) infinite`, `@keyframes np-blink { to { visibility: hidden } }`), empty meta row; NEXT header shows `nextLabel`. `CassettePlayer` passes `ended={sideEnded ? { side, prompt: !flipping } : undefined}`, `nextLabel={sideEnded || currentTrackIndex >= sideEnd ? \`NEXT · SIDE ${otherSide(side)}\` : 'NEXT'}`, and while ended `nextTrack = restartQueue?.[0] ?? displayQueue[currentTrackIndex + 1]`.

- [ ] **Step 7: Gates** — `npm run check:side && npm run lint && npm run build` → pass / no errors / exit 0.

- [ ] **Step 8: Browser check (5174, `/?try&side-ms=90000`)** — insert a tape, PLAY:
  - NEXT twice: on the 3rd song the NEXT header reads `NEXT · SIDE B`; NEXT again → clunk, deck stopped, motor silent, LCD `END OF SIDE A` with the blinking prompt and side B's first song dimmed. NEXT does nothing there; PREV replays the 3rd song and the side ends again after it.
  - PREV on a side's first song restarts it (no jump back to side A).
  - Hold F.F through the 3rd song's end (dispatch `mousedown` on the F.F button from the console, mouseup after the end) → `__kassetteTry.player().element` has `playbackRate === 1` and `muted === false`; same with REWIND held at the end.
  - With a Pace target set, drag Energy during the 3rd song while playing → the side still ends after the 3rd song (no 4th song plays).
  - `__kassetteTry.jumpToEnd()` lands on the side's last song, not the tape's.
  - `localStorage['kassette-player']` shows `"version":3` and `"autoReverse":false`; volume and targets survive a reload.

- [ ] **Step 9: Commit** — `feat(side): sides along the mixtape — windows stop at the side's end`

---

### Task 3: The counter corner

**Files:**
- Create: `src/components/TapeCounter.tsx`
- Modify: `src/components/CassettePlayer.tsx` (render it after the logo, `onPress={playReg}`), `src/index.css` (`.np-counter*`)

**Interfaces:**
- Consumes: `sidePositionOf`, `counterUnits`, `side`, `sideMs`, `counterMarkMs`, `autoReverse`, `setSide`, `setAutoReverse`.
- Produces: `TapeCounter({ onPress }: { onPress: () => void })`.

- [ ] **Step 1: Build `TapeCounter`.** Target = `counterUnits(pos / sideMs) − counterUnits(mark / sideMs)` (unwrapped). The shown value chases it each animation frame, `shown += (target − shown) · (1 − e^(−dt / 0.12 s))`, snapping within 0.01; re-render only when `floor(shown + 1e-6) mod 1000` changes (that is the 3 digits). RESET → `setSide({ counterMarkMs: sidePositionOf(getState()) })`; AUTO-REV → `setAutoReverse(!autoReverse)`, `aria-pressed`; both call `onPress`. The screen has `role="img"` and `aria-label="Tape counter 047, side A"`. Layout and CSS exactly as in Global Constraints (labels row a sibling of the screen, both absolutely positioned in deck px, `z-index: 4`; buttons unstyled apart from the label font, `:focus-visible` outline).

- [ ] **Step 2: Gates** — `npm run check:side && npm run lint && npm run build`.

- [ ] **Step 3: Browser check (5174, `/?try&side-ms=90000`)**
  - Screenshot of the deck: the screen mirrors the logo (same top and size; right edge ~17 px in from the deck body's right edge), labels above it aligned to its edges.
  - PLAY ticks it up; NEXT spins it forward within ~0.5 s; REWIND runs it back; with `side-ms=90000` it reads ≈700 (± 5) at END OF SIDE A.
  - RESET mid-song → 000; REWIND past the mark → 999, 998…
  - AUTO-REV click: LED lights, `aria-pressed="true"`, survives a reload; a reload starts at SIDE A 000.
  - Keyboard: Tab reaches RESET and AUTO-REV; Space/Enter press them.

- [ ] **Step 4: Commit** — `feat(side): tape counter with RESET and AUTO-REV in the deck's corner`

---

### Task 4: The flip, auto-reverse and the mixtape running out

**Files:**
- Modify: `src/components/CassettePlayer.tsx`, `src/components/PlaylistController.tsx`

**Interfaces:**
- Consumes: Task 2's store fields/actions, `endSide`, `FLIP`, `freshQueue`, `shuffleTracks`; Task 3's AUTO-REV button (for the checks).
- Produces (`CassettePlayer`, internal): `flipTape()`, `beginNextSide()`; flip timers in a ref, cleared on unmount.

- [ ] **Step 1: Restart decision in `endSide`.** `runOut = cur + 1 >= q.length`; `demoOver = isPreviewMode() && side === 'B'`; if either, `restartBase = shuffleTracks(cassette.tracks)`. `demoOver` → `setTapeEnded(true)`. Then: `autoReverse && !(demoOver && !useMusicStore.getState().isAuthenticated)` → `flipTape()` (no clunk); else `playEject()`.

- [ ] **Step 2: `flipTape()` / `beginNextSide()`.** `flipTape`: ignored unless ended and not flipping. `document.hidden` → `setSide({ side: other, endedPosMs: 0, counterMarkMs: 0 })` then `beginNextSide()` at once, no sounds. Otherwise `setSide({ flipping: true })`, `playDoorOpen()` + door to −45 over `FLIP.doorS`; at `turnAtMs` `setSide({ side: other, endedPosMs: 0, counterMarkMs: 0 })`; at `closeAtMs` `playTapeInsert()` + door to 0; at `startAtMs` `beginNextSide()`. `beginNextSide`: with `restartBase` → `restartMixtape(restartBase, restartQueue ?? restartBase)`, start 0; else start `cur + 1` (if that is past the queue, restart with a fresh shuffle as a safety net); then `setSide({ sideStart: start, sideEnded: false, flipping: false, restartBase: null, restartQueue: null })`, index = start, time 0, `setPendingPlay(true)`, `playQueueFrom(q, start, sideEndIndex(q, start, sideMs))` (false → unlatch).

- [ ] **Step 3: Who can flip.** PLAY while ended → `flipTape()`. Media-session `play` → `sideEnded ? handlePlay() : handlePause()`. Every transport handler (PLAY, PAUSE, STOP, NEXT, PREV, F.F, REWIND, EJECT, arrows, media keys) returns early while `flipping`.

- [ ] **Step 4: PlaylistController.**
  - `applyAll` while ended: with `restartBase` → `setSide({ restartQueue: freshQueue(restartBase, subs, sort) })` and return (no queue rebuild). Without it, after the rebuild: nothing after `idx` → `setSide({ restartBase: shuffle(tape), restartQueue: freshQueue(that, subs, sort) })`.
  - An effect on `restartBase` (set, `restartQueue` still null) → `applyAll(filters, subgenresRef.current)`.
  - The "tape inserted with targets set" effect keys on `insertSeq` instead of `baseQueue` (a restart replaces `baseQueue` and must not re-apply with subgenres `[]`).

- [ ] **Step 5: Gates** — `npm run check:side && npm run lint && npm run build`.

- [ ] **Step 6: Browser check (5174, `/?try&side-ms=90000`)**
  - At END OF SIDE A press PLAY: door opens (sound), ~0.35 s later side switches, door closes (insert sound), side B's first song plays ≈1.2 s after the press. Double-click PLAY, press EJECT and ← → during it: one flip, nothing else.
  - The counter spins back to 000 during the flip.
  - AUTO-REV on → at the next side end the flip runs by itself, no clunk, no prompt.
  - Play side B to its end (signed out): the sign-up card shows; the flip did not run. "Keep listening" → END OF SIDE B stays; PLAY flips and side A starts a fresh shuffle: `__kassetteTry.stores.player.getState()` has `playedIds.size` ≤ 1 and a `baseQueue` order different from before the flip.
  - Pick a subgenre, end a side by running the mixtape out (`/?try&side-ms=99999999` on a tape filtered to one subgenre): the NEXT column shows a song from that subgenre; move a slider → that NEXT song can change, the side stays ended; PLAY → the new side keeps the subgenre and targets.
  - Switch to another tab during an auto-reverse side end (shorten with `side-ms=30000`): when you come back, side B is already playing.

- [ ] **Step 7: Commit** — `feat(side): flip the tape with PLAY or auto-reverse; restart when the mixtape runs out`

---

### Task 5: The tape in the bay turns over

**Files:**
- Modify: `src/components/BayTape3D.tsx`, `src/components/tape3d/genreLooks.ts`, `src/components/tape3d/TapeModel.tsx`, `src/components/CassetteTapeBody.tsx`, `src/components/CassettePlayer.tsx` (pass `side` to the two bay `CassetteTapeBody` uses)

**Interfaces:**
- Consumes: `side`, `flipping`, `sideMs`, `sidePositionOf`, `FLIP.turnS`.
- Produces: `TapeLook.stickerB?: THREE.Texture | null`; `makeSticker(color, genre, tracks, letter: Side)` (cache key includes the letter); `CassetteTapeBody` prop `side?: Side` (default `'A'`, the sticker letter).

- [ ] **Step 1: Packs per side.** `progress = side === 'A' ? f : 1 − f`, `f = clamp(sidePositionOf(s) / s.sideMs, 0, 1)`; reel speed sign `side === 'B' ? −1 : 1`.

- [ ] **Step 2: The turn.** Wrap `TapeModel` in a group whose `rotation.y` targets `turns · π` (`turns` +1 on every `side` change). A change while `flipping` eases over `FLIP.turnS` (ease-in-out); otherwise (insert/eject reset, hidden-tab flip) it snaps.

- [ ] **Step 3: Side B sticker.** `useGenreLook` also builds `stickerB` (letter `B`); `TapeModel`'s `face('B')` renders it with its own material clone, same plane and position as side A's.

- [ ] **Step 4: 2D fallback.** `CassetteTapeBody` sticker shows the `side` letter.

- [ ] **Step 5: Gates** — `npm run check:side && npm run lint && npm run build`.

- [ ] **Step 6: Browser check (5174, `/?try&side-ms=90000`)**
  - During the flip the tape turns 180° about its vertical axis, not clipped by the bay; side B's face shows the sticker with `B` (also on Folk and Pop, the clear shells).
  - Side A: full pack on the right at the start, winding left; at the side's end the left pack is full. After the flip: full on the right again, reels turning the same way as on side A, winding left.
  - The carousel tapes look as before from the front.
  - 2D fallback: temporarily add `throw new Error('2d check')` at the top of `BayScene` (not committed), reload, flip → the 2D tape's sticker letter changes to `B`; remove the throw.

- [ ] **Step 7: Commit** — `feat(side): the bay tape turns over, winds per side and shows side B`

---

### Task 6: Docs + Benjamin's signed-in check

**Files:**
- Modify: `CLAUDE.md` (Project Structure: `lib/tapeSide.ts`, `lib/playerPersist.ts`, `components/TapeCounter.tsx`, `scripts/check-side.ts`; playerStore line; a "Side A / Side B + tape counter" section; Queue Management: windows clipped at the side's end; Dev Commands: `npm run check:side`, `?side-ms=`)

- [ ] **Step 1: Update CLAUDE.md**, then `npm run check:side && npm run lint && npm run build`.

- [ ] **Step 2: Commit** — `docs: Side A / Side B and the tape counter`

- [ ] **Step 3: Serve the branch on 5173** (stop main's dev server tab, run this worktree's `npm run dev` there) and hand Benjamin this checklist, signed in:
  - A real tape with `/?side-ms=600000` (10-minute sides): a side ends after the last song that fits, with a clunk; PLAY flips; the counter and packs agree.
  - Move filters mid-side (live re-sort) and press STOP / PAUSE mid-side: the side still ends at a song boundary, heard songs don't return.
  - AUTO-REV on: the next side starts by itself.
  - Without `side-ms`, one full 45-minute side if he has the time (optional).
