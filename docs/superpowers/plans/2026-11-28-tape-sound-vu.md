# Tape Sound + Music-Following VU Meter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The LO/MID/HI switch adds tape hiss and (if Benjamin's ears approve) wow & flutter, and the signed-in VU gauge moves with each song's tempo and Energy.

**Architecture:** Pure models in `src/lib/` (`tapeCharacter.ts` for hiss/wobble values, `vuModel.ts` for the meter) feed two thin runtime pieces: a hiss generator in its own AudioContext (`services/tapeHiss.ts`, driven by a hook) and a wobble loop on the playing element's `playbackRate` (`hooks/useTapeWobble.ts`). `useVUMeter` gains a music-model input used whenever no analyser is given.

**Tech Stack:** React 19 + TypeScript (`import type` for types), Web Audio API, Zustand, Vite.

**Spec:** `docs/superpowers/specs/2026-11-28-tape-sound-vu-design.md`

## Global Constraints
- HI = no hiss, no wobble, no audible change. MID = light. LO = clear.
- Hiss: white noise band-limited by a 2 kHz high-pass + 12 kHz low-pass; gain × volume knob: `HISS_GAIN = { lo: 0.03, mid: 0.01, hi: 0 }` (≈ −30 / −40 dB); runs exactly while the motor runs (`isPlaying || playbackState === 'loading'`).
- Wobble on LO: wow ±0.25 % (0.6 Hz sine + 0.37 × a 0.23 Hz sine for irregularity) + flutter ±0.06 % at 7 Hz; MID half of each; HI none. Pitch-keeping off (`preservesPitch = false`, `webkitPreservesPitch = false`) on the element while wobbling. Paused while FF or rewind is held; FF's 8× always wins.
- Wobble only ships if Benjamin's listening test passes: one constant `TAPE_WOBBLE_ENABLED` decides; false = the hook is inert and pitch-keeping is left alone.
- VU (signed in): tempo pulses through VU ballistics (attack τ 0.08 s, release τ 0.25 s); defaults for unanalysed / unanalyzable tracks `{ bpm: 100, energy: 50 }`; free-tempo tracks get slow swells, no pulses. Try-it mode keeps its real analyser.
- The dB gauge reads the bars' average linearly in both modes (`min(1, avg) × volume`) — the old `sqrt(avg·4)` pinned it at the top.
- No test runner: gates are `npm run lint` + `npm run build`; pure models are checked by running them in Node via esbuild (command in each task); runtime by browser checks on a signed-out dev server on port 5174 (try-it mode), and the final listening check by Benjamin on 5173 (signed in). Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. **MusicKit resets `playbackRate` on its own** (track change, seek, buffering): the wobble must reassert itself, and never fight FF's 8×. Owned by Task 3.
2. **Hiss outlives the tape** (pause, stop, eject, end of tape, sign out, unmount): noise must stop with the motor. Owned by Task 2.
3. **Volume 0 or a quality change mid-play:** hiss silent at volume 0 and follows the knob; switching to HI returns `playbackRate` to exactly 1 and stops the hiss. Owned by Tasks 2 and 3.
4. **Hidden tab:** animation frames stop, so a rate frozen at 1.003 would play the music slightly off-speed in the background — the wobble returns the rate to 1 while the page is hidden. Owned by Task 3.
5. **Odd analysis data** (tombstone, missing BPM, BPM outside 50–200, free tempo): the meter never shows NaN, never freezes, falls back to the defaults. Owned by Task 4.

---

### Task 1: Tape character values

**Files:**
- Create: `src/lib/tapeCharacter.ts`

**Interfaces:**
- Produces:
  - `HISS_GAIN: Record<AudioQuality, number>` = `{ lo: 0.03, mid: 0.01, hi: 0 }`
  - `WOBBLE: Record<AudioQuality, { wow: number; flutter: number }>` = `{ lo: { wow: 0.0025, flutter: 0.0006 }, mid: { wow: 0.00125, flutter: 0.0003 }, hi: { wow: 0, flutter: 0 } }`
  - `TAPE_WOBBLE_ENABLED: boolean` (starts `true`; Task 5 sets it from the listening test)
  - `wobbleRate(tSeconds: number, q: AudioQuality): number` = `1 + wow·(sin(2π·0.6·t) + 0.37·sin(2π·0.23·t + 1.1)) / 1.37 + flutter·sin(2π·7·t)`

- [ ] **Step 1: Write the Node check** `scratch/check-tape.mjs` (in the session scratchpad, not the repo): imports the bundled module, samples `wobbleRate` every 10 ms for 60 s per quality, asserts: HI is exactly 1 everywhere; LO stays within `1 ± 0.0031` and its mean is within `1 ± 0.0002`; MID's max deviation is half of LO's (±5 %).
- [ ] **Step 2: Run it (RED)** — `npx esbuild src/lib/tapeCharacter.ts --bundle --format=esm --outfile=$SCRATCH/tape.mjs` fails (file missing).
- [ ] **Step 3: Implement `src/lib/tapeCharacter.ts`.**
- [ ] **Step 4: Run the bundle + `node $SCRATCH/check-tape.mjs` (GREEN)** → all assertions pass; `npm run lint && npm run build` clean.
- [ ] **Step 5: Commit** — `feat(tape): tape character values (hiss gains, wobble)`

---

### Task 2: Tape hiss

**Files:**
- Create: `src/services/tapeHiss.ts`, `src/hooks/useTapeHiss.ts`, `src/dev/tapeHooks.ts`
- Modify: `src/components/CassettePlayer.tsx` (call the hook beside `useMotorSFX`), `src/main.tsx` (DEV import of `tapeHooks`)

**Interfaces:**
- Consumes: `HISS_GAIN` (Task 1).
- Produces:
  - `setTapeHiss(state: { running: boolean; quality: AudioQuality; volume: number }): void` — own `AudioContext` created lazily on the first `running: true`; a 2 s white-noise buffer looped through high-pass 2000 Hz → low-pass 12000 Hz → gain → destination; gain ramps (`setTargetAtTime`, τ 0.03 s) to `HISS_GAIN[q] × volume`; the source is stopped when not running or when the target gain is 0.
  - `tapeHissLevel(): number` — the current target gain (0 when stopped), for checks.
  - `useTapeHiss(running: boolean, quality: AudioQuality, volume: number): void` — calls `setTapeHiss` on every change and `{ running: false }` on unmount.
  - `window.__kassetteTape` (DEV): `{ hissLevel: tapeHissLevel }` (Task 3 adds the wobble toggle).
- CassettePlayer: `useTapeHiss(isPlaying || playbackState === 'loading', quality, volume)`.

- [ ] **Step 1: RED** — on 5174 (signed out, `/?try`), insert a tape, Play, switch to LO: `typeof __kassetteTape` → `"undefined"`.
- [ ] **Step 2: Implement** the service, hook, wiring and DEV handle.
- [ ] **Step 3: Gates** — `npm run lint && npm run build` clean.
- [ ] **Step 4: Browser check (5174, `/?try`)**: playing at LO → `__kassetteTape.hissLevel()` ≈ `0.03 × volume`; MID ≈ `0.01 × volume`; HI → `0`. Volume knob to 0 → `0`. Pause → `0`; Play → back; Stop → `0`; Eject → `0`; end of a tape (`__kassetteTry.jumpToEnd()`) → `0` (Review Focus 2, 3).
- [ ] **Step 5: Commit** — `feat(tape): hiss on MID and LO, in its own audio channel`

---

### Task 3: Wow & flutter

**Files:**
- Create: `src/hooks/useTapeWobble.ts`
- Modify: `src/components/CassettePlayer.tsx`, `src/dev/tapeHooks.ts`

**Interfaces:**
- Consumes: `wobbleRate`, `WOBBLE`, `TAPE_WOBBLE_ENABLED` (Task 1); `getPlaybackElement()` (appleMusic.ts).
- Produces:
  - `useTapeWobble(running: boolean, quality: AudioQuality, held: boolean): void` — while `TAPE_WOBBLE_ENABLED && running && !held && WOBBLE[quality].wow > 0 && !document.hidden`, a `requestAnimationFrame` loop sets `el.playbackRate = wobbleRate(t, quality)` on `getPlaybackElement()` every frame (re-reading the element each frame, so a swapped or reset element is picked up) and sets pitch-keeping off on it. Leaving that condition sets `playbackRate = 1` once — except while `held` (FF/rewind own the rate then). `visibilitychange` → hidden resets to 1 (Review Focus 4).
  - DEV: `__kassetteTape.wobble(on: boolean)` overrides `TAPE_WOBBLE_ENABLED` at runtime (for A/B listening); `__kassetteTape.rate()` returns the element's current `playbackRate`.
- CassettePlayer: `useTapeWobble(isPlaying, quality, reelModifier !== 0)`.

- [ ] **Step 1: RED** — on 5174 playing at LO, sample `__kassetteTape.rate?.()` 20× over 2 s → not a function / constant 1.
- [ ] **Step 2: Implement** the hook, wiring and DEV toggle.
- [ ] **Step 3: Gates** — `npm run lint && npm run build` clean.
- [ ] **Step 4: Browser check (5174, `/?try`)**: LO → 20 samples over 2 s all within `1 ± 0.0031`, not all equal; MID within `1 ± 0.0016`; HI → exactly 1. Hold FF → 8; release → wobbling again within 200 ms. Next track (→ key) → still wobbling (Review Focus 1). Pause → 1. Switch LO→HI while playing → exactly 1 (Review Focus 3). `__kassetteTape.wobble(false)` → exactly 1 while playing.
- [ ] **Step 5: Commit** — `feat(tape): wow and flutter on MID and LO`

---

### Task 4: VU meter that follows the music

**Files:**
- Create: `src/lib/vuModel.ts`
- Modify: `src/hooks/useVUMeter.ts`, `src/components/CassettePlayer.tsx`

**Interfaces:**
- Produces:
  - `interface VuMusic { bpm: number | null; energy: number }` (bpm null = free tempo; energy 0–100 within the inserted tape); `VU_DEFAULT: VuMusic = { bpm: 100, energy: 50 }`.
  - `vuTarget(tSeconds: number, m: VuMusic): number` (0–1): base `0.35 + 0.35·e` (e = energy/100); with a bpm (clamped 50–200): per-beat pulse `swing·exp(−phase·T/0.12)` with `swing = (0.10 + 0.25·e)·(0.8 + 0.4·r)` where `r` is a deterministic pseudo-random 0–1 per beat index, ×1.15 on every 4th beat; free tempo: `0.12·sin(2π·0.13t) + 0.06·sin(2π·0.31t + 1.3)` instead of pulses; plus ±0.03 seeded jitter; clamped 0–1.
  - `vuStep(level: number, target: number, dt: number): number` — one-pole: attack τ 0.08 s when rising, release τ 0.25 s when falling.
  - `useVUMeter(isPlaying: boolean, getAnalyser?: () => AnalyserNode | null, music?: VuMusic): number[]` — with an analyser: unchanged; else with `music`: 12 bars all equal to the ballistic level (`vuStep` toward `vuTarget(now, music)` each frame, every ~33 ms); else the old simulation.
- CassettePlayer: builds `VuMusic` for the current track from its features (`usePlayerStore((s) => s.featuresMap.get(currentTrack?.id ?? ''))` selector) and `getTapeNormalizer(featuresMap, currentCassette.tracks)`: `bpm = isFreeTempo(f) ? null : f.bpm`, `energy = norm.energy`; `VU_DEFAULT` when unanalysed or a tombstone. Gauge: `scaledVU = Math.min(1, avgVU) * volume` in both modes. DEV only: `?vu-model` makes try-it mode use the model instead of the analyser (for checking).

- [ ] **Step 1: Write the Node check** `$SCRATCH/check-vu.mjs`: simulate 8 s at 60 fps through `vuStep(vuTarget)`: (a) 120 BPM, energy 80 vs energy 20 → mean level higher for 80, and peak-to-peak larger; (b) 120 BPM → the level's dominant period (autocorrelation of the last 6 s) within 0.5 s ± 0.05; (c) free tempo → no autocorrelation peak near any 0.3–1.2 s beat period above 0.5; (d) `{ bpm: NaN, energy: NaN }`, `{ bpm: 400, energy: 150 }`, `{ bpm: 10, energy: -5 }` → every value finite and within 0–1 (Review Focus 5).
- [ ] **Step 2: RED** — the esbuild bundle of `src/lib/vuModel.ts` fails (file missing).
- [ ] **Step 3: Implement** `vuModel.ts`, the `useVUMeter` branch and the CassettePlayer wiring (sanitise NaN / out-of-range inputs inside `vuTarget`).
- [ ] **Step 4: GREEN** — bundle + `node $SCRATCH/check-vu.mjs` passes; `npm run lint && npm run build` clean.
- [ ] **Step 5: Browser check (5174, `/?try&vu-model`)**: playing → the gauge's `top` sampled every 50 ms for 3 s varies by ≥ 20 px and is never the pinned value (0); paused → falls to 286 as before. Without `vu-model` the try-mode gauge still moves from the analyser.
- [ ] **Step 6: Commit** — `feat(vu): the meter bobs at each song's tempo, sized by Energy`

---

### Task 5: Docs, review, listening check

**Files:**
- Modify: `CLAUDE.md` (Project Structure entries for `lib/tapeCharacter.ts`, `lib/vuModel.ts`, `services/tapeHiss.ts`, `hooks/useTapeHiss.ts`, `hooks/useTapeWobble.ts`, `dev/tapeHooks.ts`; replace the "VU meter" section with the music-driven model; add a "Tape sound" section with the values above and the `TAPE_WOBBLE_ENABLED` switch)

- [ ] **Step 1: Docs**, then `npm run lint && npm run build` clean; commit `docs: tape sound and the music-following VU meter`.
- [ ] **Step 2: Whole-branch review** (fresh reviewer) and its fix pass.
- [ ] **Step 3: Hand-over** — switch 5173 to the branch; Benjamin's listening check, signed in: HI unchanged; MID/LO hiss audible, following the volume knob, stopping with the tape; LO wobble: clicks, stutter or dropouts? LCD clock right? (`__kassetteTape.wobble(false)` in the console for an A/B); meter bobbing in tempo, bigger on loud songs, calm on quiet ones, drifting on beatless ones. **If the wobble fails his test:** set `TAPE_WOBBLE_ENABLED = false`, commit `fix(tape): ship without wow and flutter`, and say so in the docs. Either way, then remove the DEV `wobble()` toggle (the spec's test handle is removed after the test). Merge only on his word.
