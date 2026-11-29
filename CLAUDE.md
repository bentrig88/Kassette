# Kassette — Project Brief & Development Log

## Concept
An online Cassette Tape Player connected to the user's Apple Music library.
The UI consists of three zones stacked vertically:
1. **Cassette Carousel** — genre cassettes float across the top, the user drags or uses arrow keys to browse and clicks "Insert Tape" to load one into the player.
2. **Cassette Player** — a hardware-inspired player with VU meter, volume slider, LCD track display, audio quality selector, and transport controls.
3. **Playlist Controller** — three sliders (Pace, Energy, Mood) that will filter the queue in Phase 2.

---

## Tech Stack
- **Vite + React 19 + TypeScript** (`verbatimModuleSyntax` enabled — always use `import type` for type-only imports)
- **Zustand v5** — state management
- **Framer Motion v12** — carousel drag + cassette insert animation
- **MusicKit JS v3** — loaded via CDN script tag in `index.html` (NOT via npm)
- **Web Audio API** — tape quality filter (low-pass) + VU meter simulation
- **essentia.js 0.1.3** (pinned exact) — WASM MIR library for audio-feature extraction, worker-only
- **lottie-react** — plays the pre-auth loader Lottie animations
- Custom type declarations in `src/types/musickit.d.ts` for MusicKit v3 API

---

## Project Structure
```
api/
  token.ts            Vercel function GET /api/token: signs 30-day MusicKit developer tokens server-side (also reused by the dev route in vite.config.ts)
scripts/
  check-token.ts      `npm run check:token` — checks for the token signer + the client's token test (throwaway key)
  check-keys.ts       `npm run check:keys` — checks for the keyboard rules (lib/deckKeys.ts)
  check-side.ts       `npm run check:side` — checks for the side math (lib/tapeSide.ts) and the store migration (lib/playerPersist.ts)
  encode-tape-art.mjs `npm run encode:tape-art` — GPU-compresses the 8 body artworks to src/assets/tapes/ktx2/*.ktx2 (UASTC; needs macOS sips + devDeps ktx2-encoder, pngjs)
src/
  types/
    musickit.d.ts       MusicKit v3 type declarations (custom, not @types/musickit-js)
    music.ts            App types: Genre, Cassette, Track, PlaybackState, AudioQuality
  store/
    musicStore.ts       Auth state, cassettes array, selected carousel index, loading
    playerStore.ts      Playback state, inserted cassette, queuedTracks, baseQueue (whole tape, shuffled per insert), queueDirty, volume, quality, filter targets (`filters`, null = Any) + matchBand, playedIds listening history, side state (side, sideMs, sideStart, sideEnded, endedPosMs, counterMarkMs, flipping, restartBase/restartQueue, insertSeq) + selectors deckQueue / sideEndOf / sidePositionOf (persisted: volume + filters + autoReverse)
  services/
    appleMusic.ts       MusicKit configure/auth, parallel library fetch, cassette builder (via genreTable), queue loader, orderByFilters (target match band) + rebuildQueue
    libraryCache.ts     IndexedDB library snapshot (kassette-library) — instant startup + background revalidation
    audioAnalysis.ts    analyzePCM() — Essentia.js (WASM) extraction of 7 raw components (RhythmExtractor2013, Loudness, OnsetRate, DynamicComplexity, SpectralCentroidTime, KeyExtractor, Danceability) + the SCHEMA_STEPS (2: spectral flux); tops up outdated records; runs in the worker
    spectralFlux.ts     Level-independent spectral flux (plain-JS FFT) — Energy's "busy-ness" component
    analysisClient.ts   Main-thread DSP worker POOL (up to 4 workers, one clip each, active-tape requests dispatched first): mono downmix + RPC → analyzeAudioBuffer()
    featureCache.ts     IndexedDB cache (kassette-features v9; records carry schema + method, FEATURE_SCHEMA; upgrades never wipe); connection cached module-level; getAllKeys() for bulk existence check; loadSessionFeatures() startup load + stale-tombstone sweep
    featureNormalize.ts getNormalizer() / getTapeNormalizer() (memoised) — per-component mid-rank percentiles (library, or the inserted tape), composed into pace/energy/mood via signed ENERGY_WEIGHTS/MOOD_WEIGHTS and re-ranked; isFreeTempo()
    genreTable.ts       Apple genre name → exactly one tape (explicit table, keyword fallback); tapeForTrack()
    demoTapes.ts        Try-it mode: fetchDemoTapes() — 8 tapes from Apple's genre charts (dev token, plain fetch), 30 s preview tracks
    developerToken.ts   getDeveloperToken() — one shared fetch of /api/token at boot (4 s timeout), baked VITE_ token as fallback
    tapeHiss.ts         Tape hiss: looped band-limited noise in its own AudioContext (setTapeHiss / tapeHissLevel)
    previewPlayer.ts    Try-it mode: PreviewPlayer — the MusicKit slice the deck uses, playing previews through one <audio> + its own Web Audio graph
  workers/
    analysis.worker.ts  Analysis worker (one instance per pool slot): runs analyzePCM off the main thread
  lib/
    mapPool.ts          Bounded-concurrency async pool (used by the analysis hooks)
    analysisShared.ts   Shared 44.1 kHz decode OfflineAudioContext, in-flight Set (beginAnalysis/endAnalysis), active-tape hold (holdActive/whenActiveIdle)
    playbackStates.ts   MusicKit's PlaybackStates numbers without its script (playbackStates())
    tapeQuality.ts      LO/MID/HI low-pass CUTOFF table (shared by useAudioFilter and the preview player)
    tapeSide.ts         Side A / Side B math (pure, Node-checked): SIDE_MS, sideEndIndex, sidePositionMs, demoSideMs, counterUnits/counterReading, windowBounds, remapSideStart, freshQueue, FLIP timings, PACK_MIN/MAX
    playerPersist.ts    playerStore's persisted shape + migratePlayer (version 3; pure, Node-checked)
    deckKeys.ts         Keyboard rules (pure, Node-checked): deckKeyAction(event, focused element, deck covered) → action | null, holdRelease
    tapeCharacter.ts    LO/MID/HI tape character: HISS_GAIN, WOBBLE, TAPE_WOBBLE_ENABLED, wobbleRate()
    vuModel.ts          Signed-in VU motion from tempo + Energy: vuTarget() + vuStep() ballistics, VU_DEFAULT
    device.ts           isPhone() — coarse pointer + short side < 768 px (try-it mode's phone card)
    tokenShape.ts       isUsableToken() — JWT-shaped, exp > 1 min away, origin lock includes the page (guards against HTML/errors/wrong-site tokens)
    analysisJob.ts      One track's analysis (lookup → fetch → decode → worker → IndexedDB) + planAnalysis (unanalyzed first, then top-ups) + runAnalysisJobs (chunked, pipelined lookups)
  hooks/
    useDeckKeys.ts      The keyboard: ← → Space Enter E S, hold F / R (carousel before insert, CassettePlayer after); releases a held F / R on blur / hidden tab
    useVUMeter.ts       Simulated animated VU meter bars
    useAudioFilter.ts   Web Audio low-pass filter for tape quality simulation
    usePreviewAnalysis.ts   Analyzes the inserted tape's previews from the playing track on; holds the background pass while it has work
    useBackgroundAnalysis.ts Analyzes the rest of the library after a 10s delay, chunk by chunk, inserted/focused tape first; waits while the active pass has work; restarts when the track list changes
    useAssetPreloader.ts    Preloads all UI images in parallel; returns { progress: 0–1, done }
    useRewindSFX.ts     SFX chain for fast-backward (start → loop → end)
    useButtonSFX.ts     One-shot SFX for transport button presses (reg + eject variants)
    useMotorSFX.ts      Looping motor SFX that runs while playbackState is playing or loading
    useTapeHiss.ts      Drives the tape hiss (same running condition as the motor) per LO/MID/HI × volume
    useTapeWobble.ts    Wow & flutter on the playing element's playbackRate (MID/LO), paused while FF/rewind is held
    useDoorSFX.ts       One-shot SFX for door opening and tape inserting
    useVhsParams.ts     Shared VHS overlay/displacement params (CSS vars + SVG attrs, localStorage)
  components/
    AuthScreen.tsx          Apple Music connect UI — Figma diagonal layout + tape hero + displacement
    AuthIntro.tsx           Pre-auth Lottie loader (loading → reveal → red diagonal slides away)
    LoadingScreen.tsx       Post-auth library loading overlay (red → concrete crossfade, cycling LCD)
    LoadingTape3D.tsx       Loading-screen tape: lazy three.js/R3F cassette (reels, live LCD, bar, drag-to-spin)
    AuthHero3D.tsx          Sign-in hero: live 3D object (cassette + pencil + springy tape) over the photo fallback
    HeroMirror.tsx          2D copy of the 3D hero for the auth screen's VHS glitch band (no 2nd WebGL context)
    CarouselTapes3D.tsx     3D genre tapes: one full-screen canvas over the carousel (lazy)
    FlightTape3D.tsx        The insert flight, drawn inside the player's bay layer — under the door (lazy)
    BayTape3D.tsx           The inserted tape in 3D, inside the player's bay; takes over from the flight (lazy)
    TrackScreen.tsx         Presentational now/next LCD for CassettePlayer (the 3D tape redraws the same layout into a canvas)
    TrackDisplay.tsx        Owns featuresMap subscription + normalizer; renders TrackScreen for player
    CassetteCarousel.tsx    Draggable genre cassette carousel (+ "CHOOSE YOUR GENRE" title)
    CassettePlayer.tsx      Main player: VU meter, tape bay, track display, controls; side ends (endSide) and the flip (flipTape / beginNextSide)
    TapeCounter.tsx         000–999 tape counter screen (bottom-right, mirrors the logo) + RESET / AUTO-REV
    PlaylistController.tsx  3 sliders: tempo/energy/mood (driven by Essentia.js features)
    SceneBackground.tsx     Persistent generic background + decorative objects (playback)
    GenreBackground.tsx     Per-genre tape-selection photo + diagonal wipe + mouse parallax
    VhsOverlay.tsx          App-wide CSS/SVG VHS overlay (grain/scanlines/glitch/vignette/flicker)
    VhsDebug.tsx            Dev 📼 panel: all VHS + displacement-band sliders (bottom-left)
    BackgroundDebug.tsx     Dev ⚙ panel: blur + dark-overlay sliders (CSS vars, localStorage)
    SubgenreSelect.tsx      Checkbox multi-select dropdown for the Mixtape Filters subgenre picker
    TryCard.tsx             Try-it mode message card (end of tape, phones, empty library)
    tape3d/                 Procedural cassette: shapes.ts (mm layout + extrusions), textures.ts (LCD/shadow/grain canvases), TapeModel.tsx; genre tapes: artTemplate.ts (measures each artwork), genreShell.ts (shell cut to it), genreLooks.ts, stage.ts, stageLights.tsx
  dev/
    TapePreview.tsx         DEV ONLY `/?tape-preview` — loading screen held open with sample tracks, no sign-in
    AuthPreview.tsx         DEV ONLY `/?auth-preview` — the sign-in screen without signing out
    PlayerPreview.tsx       DEV ONLY `/?player-preview` — carousel + player with sample cassettes (8 genres), MusicKit stub
    tapeHooks.ts            DEV ONLY `window.__kassetteTape` — hissLevel(), hissCutoff(), hissLoopSeconds(), rate()
    tryHooks.ts             DEV ONLY `window.__kassetteTry` — console handles for checking try-it mode (fetchDemoTapes, player, playQueueFrom, jumpToEnd…)
  assets/
    tapes/
      cassette-body-flat.webp       Flattened WebP body for Rock (cassette1 = default)
      cassette2-body-flat.webp      … cassette style variants (2–8, one per genre)
      cassette3-body-flat.webp
      cassette4-body-flat.webp
      cassette5-body-flat.webp
      cassette6-body-flat.webp
      cassette7-body-flat.webp
      cassette8-body-flat.webp
      cassette-reel-left.svg
      cassette-reel-right.svg
      cassetteAssets.ts             Imports + genreBodyMap (genre → body WebP)
      bodyArtKtx2.ts                Body WebP URL → its KTX2 copy (the 3D tapes' GPU texture); NOT in cassetteAssets, whose every export the loading screen preloads as an image
      ktx2/cassette*-body-flat.ktx2 GPU-compressed artworks (generated — npm run encode:tape-art)
    player/
      player-*.svg / player-*.png   32 player UI assets
      playerAssets.ts
    misc/
      logo.svg                      Player bottom-left logo (replaces 3-stripe composite)
    auth/
      auth-background.webp          Concrete hero background (right side of auth screen + loading bg)
      auth-tape.webp                Red cassette + pencil hero
      auth-tape-shadow.webp         Tape ground shadow
      auth-red-back.svg             Diagonal red gradient panel (auth + intro cover)
      auth-logo.svg                 Kassette wordmark
      loading_tape_back.webp        Cassette shell backdrop shown behind loading Lottie in AuthIntro
      logo_loading.json             Lottie — looping loader (solid red/cream, no gradient)
      logo_reveal.json              Lottie — one-shot reveal (gradient stops recolored to brand)
    background/
      background-generic.webp
      object-generic-1/2/3.webp
      tape_back_<genre>.webp         Per-genre tape-selection backgrounds (8; Hip-Hop→hiphop, Electronic→electro)
      genreBackgrounds.ts            genre→photo map + getWipeDirection helper
    sfx/
      SFX-rewinding-start.aac
      SFX-rewinding-loop-2.aac
      SFX-rewinding-end.aac
      SFX-kassette-button-reg-pressed.aac
      SFX-kassette-button-eject-pressed.aac
      SFX-kassette-player-motor-loop.aac
      SFX-kassette-tape-door-openning.aac
      SFX-kassette-tape-inserting.aac
    SFX-kassette-player-motor-loop.aac
  App.tsx     Auth gate, library loading, layout orchestration
  index.css   All styles (CSS custom properties, dark hardware theme)
```

---

## Environment Setup
The developer token renews itself (see "Self-renewing developer token"). `.env.local` (gitignored) holds:
```
# dev route /api/token signs with the local key
APPLE_MUSIC_KEY_ID=your_key_id
APPLE_MUSIC_TEAM_ID=your_team_id
APPLE_MUSIC_PRIVATE_KEY_PATH=/absolute/path/to/AuthKey_XXXXXXXXXX.p8
# fallback only, used when /api/token fails
VITE_APPLE_MUSIC_DEVELOPER_TOKEN=your_jwt_here
```
Vercel (Production + Preview) holds `APPLE_MUSIC_PRIVATE_KEY` (the .p8 contents, Sensitive), `APPLE_MUSIC_KEY_ID` and `APPLE_MUSIC_TEAM_ID`; the `VITE_` token there is the same fallback.

### Generating a token by hand
`node generate-token.mjs` (KEY_ID, TEAM_ID and the .p8 path filled in) still makes a 180-day token — only needed for the fallback now.
The .p8 file, .env.local, and generate-token.mjs are all gitignored.

### Apple Developer Portal setup
- Create a **Media ID** (not App ID) under Identifiers
- Enable MusicKit under the Media ID's App Services tab
- Create a Key with **Media Services (MusicKit)** capability
- The key must be associated with a Media ID — not an App ID

---

## Key Technical Decisions & Findings

### Self-renewing developer token
Spec: `docs/superpowers/specs/2026-11-28-token-renewal-design.md`. The token used to be baked into the build and lapsed every ~6 months (September 2026: "Connect with Apple Music" silently broke). Now `api/token.ts` (a Vercel Node.js function, web-standard `GET`) signs one on request with the private key from Vercel's server-side env — ES256, `{ alg, kid }` / `{ iss, iat, exp }`, exactly like `generate-token.mjs` — valid **30 days**, returned as `{ token, expiresAt }` with `Cache-Control: public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800` (the CDN answers almost every request). Not configured → 503 `not-configured`, a bad key → 500 `sign-failed` with `detail: { code, base64Length }` (OpenSSL's error code and the key body's length — never the key; also logged), both `no-store`. The key is rebuilt as canonical PEM from however it was pasted (quotes, CRLF/CR, literal `\n`, indentation, line breaks stripped or turned into spaces by a single-line Secret field, or the bare base64 body) — the first preview's key failed exactly that way.
- **Origin lock:** the `origin` claim lists the deployment's own sites, from Vercel's system env (`VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, plus `APPLE_MUSIC_TOKEN_ORIGINS`, comma-separated) — never the request, so the cached token is the same for everyone. `APPLE_MUSIC_TOKEN_ORIGIN_LOCK=off` drops it. Dev tokens carry none (loopback origins are undocumented). **Apple's catalog API doesn't enforce it:** on 2026-11-28 the live token also got 200 with a foreign `Origin` header, so the lock is harmless but no real restriction there — the 30-day lifetime is what limits a copied token.
- **Client:** `getDeveloperToken()` (`services/developerToken.ts`) starts at boot in `main.tsx`; `configureMusicKit` and the try-it chart fetch await it. One shared request; anything that isn't a usable token (`isUsableToken`: HTML, an error, < 1 min left, or origin-locked to a site other than the page's — e.g. a production alias the lock doesn't list) or no answer within 4 s → the baked `VITE_` token (DEV console note); neither → `no-developer-token` (signed-out screen). A failed attempt isn't kept. DEV: `?token-fail=error|hang`.
- **Sign-in survives rotation:** MusicKit stores the user token under `music.<teamId>` (`storagePrefix` in musickit.js v3), not the developer token itself.
- **Dev:** a dev-only Vite plugin (`devTokenRoute` in `vite.config.ts`) answers `/api/token` with the same `tokenResponse`, reading the .p8 at `APPLE_MUSIC_PRIVATE_KEY_PATH` (absolute, so worktrees work); always `no-store`. The dev server refuses to serve `*.p8` files (`server.fs.deny`, on top of Vite's `.env*` / certs defaults). Checks: `npm run check:token` (Node type stripping; throwaway key). `api/` and `scripts/` are type-checked via `tsconfig.node.json`.

### MusicKit v3 queue — critical finding
`setQueue` silently ignores manually constructed `MediaItem` objects (queue stays at 0).
The root cause: manually constructed items have `cloudId: undefined`.
**Fix:** cache the original `MusicKit.MediaItem` objects from the API response during library fetch and reuse them in `setQueue`. These carry the internal `cloudId` that MusicKit needs for playback.
See `rawItemCache` in `src/services/appleMusic.ts`.

### setQueue sequence
After `setQueue`, do NOT call `changeToMediaAtIndex(0)` before `play()`.
This triggers an internal `stop()` inside MusicKit which puts the state machine into an invalid state, causing: *"The play() method was called without a previous stop() or pause() call"*.
Just call `music.play()` directly after `setQueue`.

### Tape audio quality filter
Web Audio `createMediaElementSource()` is attempted on MusicKit's `<audio>` element.
Apple Music DRM may block this in some browsers — the hook fails silently and the selector becomes visual-only. When active, three presets are applied:
- **LO**: 1800 Hz low-pass, Q 2.0 — heavy tape muffle with resonance
- **MID**: 5500 Hz low-pass, Q 1.2 — noticeably degraded
- **HI**: 20000 Hz — full quality bypass

### Fast Forward / Fast Backward
- **FF**: sets `audioElement.playbackRate = 8` on mousedown, restores to `1` on mouseup. Produces the classic chipmunk tape sound.
- **FB**: records playback position and timestamp on press. On release, calculates rewind distance at 8x rate and calls `seekToTime()` once. Audio is muted during hold. SFX chain plays around the interaction.

### Rewind SFX chain
Three `.aac` files sequenced in `useRewindSFX`:
1. `SFX-rewinding-start.aac` — plays once on button press
2. `SFX-rewinding-loop-2.aac` — loops while button is held
3. `SFX-rewinding-end.aac` — plays on release; seek + unmute happen in its `onended` callback

### Button press SFX (`useButtonSFX`)
Two `new Audio()` elements (not in the DOM), lazily initialised on first press.
- `SFX-kassette-button-reg-pressed.aac` — all transport buttons except eject
- `SFX-kassette-button-eject-pressed.aac` — eject button only
Each press resets `currentTime = 0` before calling `.play()` so rapid clicks re-trigger cleanly.

### Motor SFX (`useMotorSFX`)
`SFX-kassette-player-motor-loop.aac` loops at `volume: 0.4` whenever `isPlaying || playbackState === 'loading'`.
Starts as soon as the track begins buffering (not just when audio starts) for a realistic feel.
Plain `new Audio()` — not routed through Web Audio, so it plays independently of the tape quality filter.

### VU meter
The deck's meter is one dB gauge (`.np-db-gauge`) at `top = (1 − min(1, avg(bars)) × volume) × 230` while playing, 286 at rest; `useVUMeter(isPlaying, getAnalyser?, music?)` supplies the bars.
- **Signed in:** DRM blocks real analysis, so the playing track's tempo and Energy (within the inserted tape) drive `lib/vuModel.ts`: the gauge bobs at the tempo (an exponentially decaying pulse per beat, size `0.10 + 0.25·energy`, each beat ±20 % different, every 4th +15 %) around a base of `0.35 + 0.35·energy`, through VU ballistics (attack τ 0.08 s, release τ 0.25 s). Beat phase is unknowable (the analysed preview is an unknown 30 s of the song), so it bobs at the right speed, not on the beat. Free-tempo tracks get slow swells; unanalysed / unanalysable tracks use `VU_DEFAULT` (100 BPM, Energy 50).
- **Try-it mode:** the preview player's analyser (real spectrum). DEV: `?vu-model` forces the model there, for checking signed out.
- The old pseudo-random simulation (`generateBars`) remains only as a fallback with neither input. The old gauge formula `sqrt(avg·4)` pinned it at the top whenever music played.

### Tape sound (LO / MID / HI)
Values in `lib/tapeCharacter.ts`; spec `docs/superpowers/specs/2026-11-28-tape-sound-vu-design.md`. HI is clean (no change), MID light, LO clear. Works signed in even where DRM blocks the low-pass filter, because neither part touches the music's signal path.
- **Hiss** (`services/tapeHiss.ts` + `useTapeHiss`): a 10 s white-noise buffer (2 s read as a repeating swish) looped in its own AudioContext through a 300 Hz high-pass and a low-pass at the **same cutoff as the music** (`CUTOFF[q]`: LO 1.8 kHz, MID 5.5 kHz; Q 0.707 — the music filter's resonant Q whistles on noise), like hiss coming off a real tape through the deck's treble roll-off. (A fixed 2–12 kHz hiss refilled exactly the treble the LO filter removes, so LO stopped sounding narrow.) Gain `HISS_GAIN[q] × volume` (LO 0.071 ≈ −37 dBFS, MID 0.014 ≈ −46 dBFS once band-limited, HI 0), gliding (τ 0.03 s); runs exactly while the motor runs and stops on pause, stop, eject, tape end and unmount. If Web Audio is refused (disabled, or the browser's audio-context limit) it goes silent for the session instead of throwing — it runs in a React effect, so a throw would unmount the app.
- **Wow & flutter** (`useTapeWobble`): every animation frame sets the playing element's `playbackRate = wobbleRate(t, q)` — wow ±0.25 % (0.6 Hz + 0.37 × 0.23 Hz) + flutter ±0.06 % (7 Hz) on LO, half on MID — with pitch-keeping off (`preservesPitch` / `webkitPreservesPitch = false`), so it's heard. Leaving the wobble (stop/pause, HI, hidden tab) returns the rate to exactly 1 and restores the element's OWN pitch-keeping (remembered per element: MusicKit's keeps pitch, the preview player's doesn't) — so FF chipmunks at MID/LO and sounds as before at HI. It only writes the rate when it is within 0.05 of 1, so FF's 8× always wins, and it pauses while FF/rewind is held. `stopFF` only resets the rate if FF was actually held (the pointer merely leaving the button used to snap the wobble to 1 for a frame). `TAPE_WOBBLE_ENABLED` switches it off entirely (the hook returns early; pitch-keeping untouched) if it ever glitches Apple's stream. It passed Benjamin's signed-in listening test on 2026-11-28 (no clicks, stutter or clock drift), after which the DEV A/B switch was removed.

### Shuffle
On insert the WHOLE tape is shuffled once (Fisher-Yates, `shuffleTracks`) into `playerStore.baseQueue` / `queuedTracks` (there is no 100-track cap any more); MusicKit is only ever given 20-track windows of it (`playQueueFrom`), so the LCD matches what MusicKit is actually playing.

---

## Genres
Eight cassettes (added Jazz and Pop in Phase 2). Each Apple genre name goes on **exactly one** tape via the explicit table in `services/genreTable.ts` (the nearest tape where none is named for it); names the table doesn't list fall back to `GENRE_KEYWORDS` (longest keyword wins), and a track goes on the tape of its first genre that maps (`tapeForTrack`). Of Apple's 142 genre names only Comedy, Spoken Word and the catch-all "Music" stay off the tapes; in dev the console lists the genres of any tracks left on no tape. (It used to be substring keywords: Dancehall/Dubstep landed on two tapes, ~40 genres such as Disco, Funk, Soundtrack, Big Band, Latin and Gospel on none.)
| Genre | Color | Holds (sample) |
|---|---|---|
| Rock | #c0392b | rock, alternative, metal, punk, grunge, blues, industrial, britpop |
| Hip-Hop | #8e44ad | hip-hop/rap (all rap styles), r&b/soul, soul, neo-soul, gospel |
| Electronic | #2980b9 | electronic, dance, house, techno, dubstep, ambient, downtempo, new age, lo-fi |
| Reggae | #27ae60 | reggae, dancehall, ska, dub, afrobeats, worldwide, latin, salsa y tropical, reggaeton |
| Classical | #d4a017 | classical eras, opera, choral, orchestral, instrumental, soundtrack, original score, video game |
| Folk | #e67e22 | folk, singer/songwriter, country, americana, bluegrass, celtic, regional mexicano |
| Jazz | #1a6b8a | jazz, big band, bebop, hard bop, vocal jazz, ragtime, lounge, easy listening |
| Pop | #e91e8c | pop, pop/rock, k-pop, j-pop, disco, funk, motown, doo wop, holiday, anime, musicals |

---

## Phase 2 — Audio Analysis & Smart Sliders

### Overview
Three sliders (Pace/Tempo, Energy, Mood) dynamically re-sort the upcoming queue based on per-track audio features (BPM, energy, mood/valence).

### Audio Feature Extraction
Apple Music API does **not** expose audio features to developers (400 error on the audio-features endpoint). Instead, features are extracted from **30-second preview clips** attached to each catalog song:
1. `fetchPreviewUrls(tracks)` — batch-fetches catalog songs (300/req) and extracts `attributes.previews[0].url`
2. The clip is fetched and decoded on the main thread in ONE shared `OfflineAudioContext` at 44.1 kHz (`getDecodeContext()` in `lib/analysisShared.ts`: `decodeAudioData` resamples to its context's rate), its channels are averaged to mono, and the PCM is **transferred to a Web Worker** (`analysisClient.ts` → `workers/analysis.worker.ts`). 44100 Hz is required: Essentia's `RhythmExtractor2013` has no sampleRate parameter and assumes it. (Decoding used to happen in a real-time `AudioContext`, at the output device's rate, then got re-rendered to 44.1 kHz: on a 48 kHz device that double resampling moved brightness by up to 19%.)
3. `async analyzePCM(id, samples, sampleRate, method, prev?)` (`audioAnalysis.ts`, runs **in the worker**, off the main thread) extracts **RAW component signals** via **Essentia.js 0.1.3** (no fixed 0–100 scaling; slider values are composed from percentiles in `featureNormalize.ts`). With `prev` (an outdated record) it only runs the schema steps that record is missing — see Feature schema & upgrades.
   - **bpm**: `RhythmExtractor2013` `degara` in both passes (`multifeature` is still selectable), clamped to 50–200
   - **bpmConfidence** (optional, legacy): multifeature confidence rescaled to 0–1. Only records analysed before both passes moved to degara carry it. A value in Essentia's low band (< 0.28, raw < 1.5) adds up to 20 points of Pace distance in the sort
   - **loudness**: `Loudness` (Steven's-law `energy^0.67`)
   - **onsetRate**: `OnsetRate` — onsets/sec (rhythmic activity); its `onsets` output is a WASM vector — `.delete()`d
   - **dynamicComplexity**: `DynamicComplexity` — loudness fluctuation
   - **centroidHz**: `SpectralCentroidTime` — brightness
   - **modeScore**: `KeyExtractor` → 0–1 (major → 0.5+0.5·strength, minor → 0.5−0.5·strength)
   - **danceability**: `Danceability` — groove/pulse strength; its `dfa` output is a WASM vector — `.delete()`d
   - **spectralFlux** (schema 2): `spectralFlux.ts`, plain JS — mean half-rectified difference of consecutive L1-normalised magnitude spectra (2048/1024 Hann). Level-independent (a −6 dB copy gives the same value); the strongest single Energy signal measured (AUC 0.93 on 52 labelled clips; loudness 0.82, onset rate 0.79)
   Measured per 30 s clip: ~0.64 s end to end with degara (rhythm ~290 ms, the six Essentia components ~310 ms — OnsetRate 167, KeyExtractor 75 — spectral flux ~60 ms); multifeature ~1.83 s. LUFS (`LoudnessEBUR128`) was measured and left out: rank correlation 0.98 with `Loudness`, +550 ms per clip.
4. Results cached in IndexedDB (`kassette-features`, **v9**; connection cached as a module-level promise) via `featureCache.ts`
5. On startup, cached features are loaded via `loadSessionFeatures()` (which first deletes stale tombstones — see Unanalyzable tombstones) and bulk-loaded into `playerStore.featuresMap`

A **worker pool** (up to 4 workers, capped at `hardwareConcurrency - 1`; each holds a 35–60 MB Essentia heap) is owned by `analysisClient.ts`. Each worker runs one clip at a time; waiting clips sit in a two-level priority queue in the client, so `'active'` (inserted tape) requests always go to the next free worker ahead of `'background'` ones (round-robin posting let the background pass slow the active tape by ~30%). Responses are correlated by an incrementing `reqId` shared across all workers via a global `pending` map. The concurrency pool (below) parallelizes network + decode on the main thread; the worker pool parallelizes the heavy DSP so the UI never janks. A cross-pass `beginAnalysis`/`endAnalysis` gate in `lib/analysisShared.ts` prevents two passes from double-analyzing the same track simultaneously. Both passes run their tracks through `lib/analysisJob.ts`.

### Feature schema & upgrades
Each record carries `schema` and `method` (records from cache v8 have neither: read them through `recordSchema()` = 1 and `recordMethod()`, which infers multifeature from `bpmConfidence`). `FEATURE_SCHEMA` (featureCache.ts) is the schema new records get: **1** = the seven v8 components, **2** = + `spectralFlux`.
- The IndexedDB v9 upgrade keeps v8 records (only pre-v8 stores are dropped) and **never deletes data again**: a new component bumps `FEATURE_SCHEMA` and adds its step to `SCHEMA_STEPS` (audioAnalysis.ts); the DB version only changes for store/index changes.
- `isOutdated(f)` records are **topped up** by both passes after every unanalyzed track (`planAnalysis`): the worker runs only the missing steps and keeps everything else — a fetch + decode + ~56 ms DSP instead of a full ~0.64 s analysis. Old values keep serving until then.
- Mixed-schema percentiles stay valid because each component keeps its definition. To change what an EXISTING component measures, store it under a new field name.
- `featureNormalize`'s `FALLBACK` puts a stand-in component's percentile in the slot of one a record lacks (`spectralFlux` → `onsetRate`, i.e. the pre-flux Energy formula), so Energy works throughout the top-up.

### Library-Relative Normalization (`featureNormalize.ts`)
Raw measurements have no meaningful absolute 0–100 mapping — a fixed constant makes most tracks cluster in a narrow band and the sliders feel dead. Instead `buildNormalizer` ranks **each raw component separately** (MID-RANK percentiles: ties land mid-block), then composes `{ pace, energy, mood }` as weighted blends **in percentile space** (units never mix), re-ranked:
- `pace = P(bpm)`
- `energy = R(0.45·P(loudness) + 0.30·P(spectralFlux) − 0.25·P(dynamicComplexity))` — loud AND busy AND dense. DynamicComplexity counts AGAINST energy: it is high for wide-dynamic classical/acoustic music and low for dense, compressed masters. Records without `spectralFlux` use `P(onsetRate)` in its slot (FALLBACK).
- `mood = R(0.55·P(modeScore) + 0.25·P(danceability) + 0.20·P(centroidHz))` — major/minor mode separates happy from sad; brightness and groove mostly track energy.
- `R` = percentile among all tracks' blends, so all three sliders are uniform 0–100 (an unranked blend crowded toward the middle).

Weights are signed exported constants (`ENERGY_WEIGHTS`, `MOOD_WEIGHTS`); only their relative size and sign matter — **re-tuning them (or composing a future 4th slider from stored components) requires NO re-analysis**. Normalizers are memoised per `featuresMap` identity (WeakMap; ~9.6 ms build at 10k tracks incl. re-ranking):
- **`getTapeNormalizer(featuresMap, tape.tracks)`** ranks within the INSERTED tape — used by the slider sort, the slider markers and the LCD, so every slider spans that tape's own range (library-wide, Classical's Energy used only the bottom of the slider).
- **`getNormalizer(featuresMap)`** ranks within the whole analyzed library — used by `LoadingScreen` (no tape).
Tombstoned entries are skipped. With ≤1 analyzed track, all metrics return a neutral 50.

**Free tempo** (`isFreeTempo`): below 1.5 onsets/s the preview has no steady beat (ambient, rubato, beatless intros) and its BPM is noise — e.g. Jon Hopkins' Nightjar read as 139. The LCD shows `--` for its BPM, the Pace sort applies the full 20-point penalty, and the slider shows no Pace marker for it.

### Analysis Priority & Background Processing
Both passes use a **bounded concurrency pool** (`lib/mapPool.ts`, `CONCURRENCY = 6`) — up to 6 clips fetched + decoded + analyzed in parallel. (Previously each pass was a sequential loop with an artificial per-track delay — 100ms active / 1s background — which made full-library coverage take 30+ minutes; the pool removes that.)
- **Active cassette**: `usePreviewAnalysis(displayQueue)` analyzes the inserted tape's queue, starting from the playing track (after a mid-tape subgenre change the played start comes last). It **re-runs when the track SET changes** (keyed on the sorted track ids), NOT on reorder — so subgenre filtering triggers fresh analysis of the newly-eligible tracks (cancelling the in-flight run), while slider re-sorts don't restart it. While it has work it holds `holdActive()`, and its requests go to the workers at `'active'` priority.
- **All other tracks**: `useBackgroundAnalysis(allTracks)` starts after a 10s delay and analyzes the rest of the library, skipping already-cached entries; each lane waits (`whenActiveIdle`) while the active pass has work. At every 300-track chunk boundary it puts the inserted tape's tracks first, or with no tape in, the carousel's focused tape. It **restarts when the track list changes** (e.g. the cached library snapshot is replaced by a revalidated one), waiting only for whatever is left of the original 10 s.
- Both plan with `planAnalysis` (unanalyzed tracks first, then outdated records to top up) and run through `runAnalysisJobs`: catalog lookups 300 tracks at a time, the next chunk's lookup in flight while the current chunk is analysed, so analysis starts after one request and a failed lookup only leaves its own chunk for next time.
Both cancel cleanly on unmount / queue change (a `cancelled` flag passed to `mapPool`'s `shouldStop`).

### Sorting Logic
`orderByFilters(tracks, featuresMap, targets, normalizer?)` in `appleMusic.ts` returns `{ tracks, band }` (`sortTracksByFilters` is a thin wrapper returning `.tracks`). `targets` is `FilterTargets` — `{ tempo, energy, mood }`, each a 0–100 **target percentile** or `null` (= Any, no preference). No targets → pool order verbatim.
- Per analyzed track: the summed distance over set sliders `|target − trackPercentile|`, and its worst single-slider distance. **Pace** adds a penalty of up to 20 points for low-confidence (legacy multifeature) and the full 20 for free-tempo tracks.
- **Match band**: tracks within ±`MATCH_BAND` (20) of EVERY set target come first, in **pool order** (the per-insert shuffle), so the first tracks are a shuffled set of matches rather than nearest-first (which played the closest few, then drifted to anti-matches). If fewer than 15 tracks match, the band widens in steps of 5 up to ±50. The rest follow by distance.
- **Unknown tracks** (not yet analyzed, or tombstoned) sit at the distance a random track would have — `expectedDistance(targets)` = Σ (t² + (100−t)²)/200 — not at the end, so they're reachable while analysis is incomplete.
- **Artist spacing** (`spaceArtists`): within each part, when a track's artist matches the previous one, the next different-artist track within 12 positions is pulled forward (order otherwise preserved).
- Only the **upcoming tracks** are re-ordered — the current track is never affected; `rebuildQueue` keeps the listening history (see Mixtape Filters › Filtering logic).

### Queue Management
`playQueueFrom(tracks, startIndex, sideEnd = Infinity)` in `appleMusic.ts`:
- Loads a 20-track window from the sorted queue into MusicKit's internal queue via `setQueue`, then `play()` — **no `stop()`** (a `stop()` after `setQueue` hits MusicKit's "play() without stop/pause" invalid state and silently fails).
- The window is **clipped at the side's last song** (`windowBounds`; see Side A / Side B), so MusicKit's own auto-advance stops there and its `completed` means the side is over. `queueWindowIds` clips the same way for the `queueDirty` comparison. Every caller in CassettePlayer passes `sideEndOf(state)`.
- Used by the **Next** button, the `completed` auto-advance handler, AND `handlePlay`'s fresh start from `stopped` (so Play always plays our — possibly subgenre-filtered — `queuedTracks` from `currentTrackIndex`, not MusicKit's stale internal queue). Resuming from `paused` just calls `music.play()`.
- Keeps MusicKit's queue in sync with our sorted `queuedTracks` so auto-advance and manual skip both follow the correct order.

### Slider targets & markers
The slider thumb is the user's **target** (`playerStore.filters`), and it stays put: across tracks, tapes (a tape inserted while targets are set is ordered by them at once) and reloads. Each slider starts at **Any** (`null`: hollow thumb, the slider's value reads "Any"); clicking or dragging sets a target, the × resets it to Any. (Before Batch 3 the sliders also auto-snapped to each new track's values, which cleared the user's filter at every track change.)
- A white **tick** marks the playing (or, while stopped, the next-to-play) track's own value on each slider, per tape; there is no Pace tick for free-tempo tracks.
- The **band** shading around each target shows the match band in use (`playerStore.matchBand`, ±20 widening to ±50).
- **Live re-sort**: while any target is set, the upcoming tracks are re-ordered as analyses of THIS tape arrive (`knownSignature` = analyzed:tombstoned count changes), throttled to once per `LIVE_RESORT_MS` (1 s), with `keepNow` so the current track never jumps; mid-play changes reach MusicKit at the next track boundary (`queueDirty`). A drag right after the sliders unlocked used to stay sorted by the first ~5 analyses forever.

### Sliders Disabled State
If fewer than 5 analyzABLE upcoming tracks have analysis data (or fewer than 5 REAL analyses exist library-wide — `analyzedCount` excludes tombstones), the sliders are grayed out (`pointer-events: none`) with the message "Analyzing your tape… N/M tracks ready", where M is the unlock threshold (`min(5, analyzable upcoming)`). Unanalyzable tombstones are excluded from both N and M. A tape whose upcoming tracks are ALL tombstoned shows "No previews available for this tape" and stays disabled. They unlock automatically as analysis progresses.

### Unanalyzable tombstones
Tracks with no `catalogId` / no preview URL get a cached tombstone (`TrackFeatures.unanalyzable: true`, zeroed sentinel fields — `makeTombstone` in `featureCache.ts`). Tombstones are excluded from: analysis retries, `buildNormalizer` distributions, sort scoring (treated as unanalyzed), `analyzedCount`, and the slider-unlock denominators. The LCD shows **NO PREVIEW** for them (vs **ANALYZING…** for pending tracks). Tombstones are written **only when the catalog answered**: `fetchPreviewUrls` returns `{ urls, answered }` and retries each 300-id request once; a track whose lookup failed (offline, 429, 5xx, expired token) stays retryable, like fetch/decode errors (the old rule tombstoned a failed request's whole chunk permanently). Each tombstone carries `unanalyzableReason` (`'no-catalog'` / `'no-preview'`). On startup `loadSessionFeatures` deletes reason-less tombstones (written by the old rule) and ones older than `TOMBSTONE_TTL_MS` (30 days), so they are re-analyzed.

### Analysis method
Both passes use RhythmExtractor2013 `degara` (~0.64 s per 30 s clip end to end; no confidence — the field is omitted). `multifeature` (~1.83 s, adds a confidence) remains selectable via `analyzeAudioBuffer(id, buffer, method)` → worker message → `analyzePCM`; on 36 known-tempo clips it was no more accurate (75% vs 72% exact) and the two disagreed by an octave on ~10% of clips, so one method everywhere keeps BPMs consistent. The record's `method` field says which produced it.

### Session persistence
`playerStore` uses zustand `persist` (localStorage key `kassette-player`), partialized to `volume`, the slider targets `filters` and `autoReverse` (store `version: 3`, `migratePlayer` in `lib/playerPersist.ts`: v2 keeps volume + targets, v0/v1 keep the volume and start every target at Any; AUTO-REV starts off). The side and counter are NOT persisted: every insert starts side A at 000. Targets are kept across inserts. The library itself is snapshotted in IndexedDB (`kassette-library`, `libraryCache.ts`): startup renders cassettes instantly from the snapshot (raw MediaItems included — they carry setQueue's `cloudId`), then refetches in the background and swaps in the fresh library only if the ordered track ids changed. Sign-out clears the snapshot.

### Track Display
The CassettePlayer LCD screen shows `BPM / NRG / MOD` for the current (and next) track. **BPM is the actual detected tempo** (`--` for free-tempo tracks); **NRG and MOD are the re-ranked percentiles** (0–100) within the inserted tape (`getTapeNormalizer`), not raw values.

### Known Limitations / Future Work
- Mood is mostly major/minor mode (+ groove, brightness) — a real musical signal, though still a heuristic proxy for valence (no trained model).
- BPM octave errors remain the main tempo error (degara doubles slow songs / halves fast ones on ~19% of 36 labelled clips). A TempoCNN spike (deeptemp k16 via tfjs, audit Batch 4) got 30/36 exact vs degara's 26/36 and breaks no labelled clip, but it is NOT adopted: its weights are AGPL v3, inference costs ~0.7 s per clip on the tfjs CPU backend (WebGL untested), and it adds ~1.3 MB gzipped. Adopting it would store its result under a new field (e.g. `bpmCnn`) via a schema step.
- **Essentia WASM objects are NOT garbage-collected** — every vector (`arrayToVector` result, and RhythmExtractor2013's `ticks`/`estimates`/`bpmIntervals` outputs) must be `.delete()`d or the WASM heap exhausts over a full-library run. `analyzePCM` does this in try/finally.
- The real-time `AnalyserNode` analysis path (`feedFrame`/`computeFeatures`/`useTrackAnalysis`) was dead code and has been **removed** — only the preview-clip worker path runs.
- Phase 3 will redesign the full UI

---

## Key Technical Decisions & Findings (Phase 2 additions)

### essentia.js import pattern (version-specific — 0.1.3)
The worker imports the ES dist entries directly: `import Essentia from 'essentia.js/dist/essentia.js-core.es.js'` (default export, a class) + `import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js'` (an Emscripten Module object with the WASM **base64-embedded**, sync-instantiated — no separate `.wasm` asset for Vite to resolve, which is why this build works in the module worker with zero Vite config). The package ships no `types` entry — ambient declarations live in `src/types/essentia.d.ts`. One `Essentia` instance per worker via a lazy `getEssentia()` singleton. dist entry layouts vary across essentia.js versions — that's why the version is pinned exact. The 2.5 MB worker chunk is lazy (first analysis), never in the main entry chunk.

### MusicKit play() after setQueue
After calling `setQueue`, call `music.play()` directly — do NOT call `music.stop()` first. `setQueue` already resets internal state; an explicit `stop()` puts MusicKit into an invalid state causing *"play() was called without a previous stop() or pause() call"* on the subsequent `play()`.

### Apple Music Audio Features API
`GET /v1/catalog/{storefront}/songs/{id}/audio-features` returns 400 "No relationship found matching 'audio-features'". The `include=audio-features` parameter on the songs endpoint is also silently ignored. Audio features are NOT available to standard Apple developer accounts.

### Preview Audio CORS
Apple's preview URLs (`audio-ssl.itunes.apple.com`) support CORS browser fetch. Decoding with `AudioContext.decodeAudioData()` works. ~30s AAC clips, ~1-2MB each.

### MusicKit nowPlayingItemDidChange — track index sync
`music.queue.position` reflects MusicKit's internal queue order, which diverges from `queuedTracks` after a re-sort. Fix: look up `music.nowPlayingItem?.id` in `queuedTracks` by ID to get the correct index. See `onNowPlayingChange` in `CassettePlayer.tsx`.

---

## Post-auth Loading Screen (Phase 3)

### Overview
After MusicKit authorization, a full-screen `LoadingScreen` overlay (`src/components/LoadingScreen.tsx`) replaces the old bare loading spinner. It sits on top of the player (which mounts underneath as soon as cassettes exist, so the fade-out crossfades seamlessly).

### Flow
1. **Red phase** (~1s): solid red field; the 3D tape (`LoadingTape3D.tsx`, see "3D Loading Tape" below) fades in with endlessly spinning reels and an LCD that cycles through RANDOM real library tracks (streamed live via `fetchLibraryTracks` `onProgress`). Meta uses cached features when available, otherwise a dim "—".
2. **Concrete phase** (after 1s): crossfades to `auth-background.webp` at 40% opacity under a white bottom→top gradient, with heading "LOADING YOUR LIBRARY / BUILDING YOUR KASSETTES" and an animated drop-shadow on the tape. The tape drifts and rotates slowly.
3. **Exit**: once library fetch is done AND `useAssetPreloader` reports complete, the overlay fades out (0.45s) revealing the player. `onComplete` unmounts it.
4. **Loading bar**: `0.5 · libraryProgress + 0.5 · assetProgress` drives the bar on the tape.

### New components
- **`TrackScreen`** (`src/components/TrackScreen.tsx`) — presentational now/next LCD; used by `CassettePlayer` (via `TrackDisplay`); the 3D loading tape redraws the same layout into a canvas texture (`tape3d/textures.ts` `drawLcd`). Props: `now`, `nowTime`, `nowDuration`, `nowProgress`, `nowMeta`, `next`, `nextMeta`.
- **`TrackDisplay`** (`src/components/TrackDisplay.tsx`) — owns the `featuresMap` Zustand subscription + normalizer so `CassettePlayer` no longer re-renders on every analyzed track. Wrapped in `React.memo`.
- **`useAssetPreloader`** (`src/hooks/useAssetPreloader.ts`) — preloads all player + cassette + scene + auth images in parallel. Failed images count as done; 15s safety timeout forces completion. Does NOT preload the 8 genre backgrounds (those are prefetched lazily by `GenreBackground`).

### App-level wiring (`App.tsx`)
- `loadingComplete` + `tracksSoFar` state in `App`.
- `LoadingScreen` rendered as an overlay while `isAuthenticated && !error && !loadingComplete`.
- The player renders once `cassettes.length > 0` (mounts under the opaque overlay for the crossfade).
- `featuresMap` subscription lives in `LoadingScreen` / `TrackDisplay`, NOT in `App`.
- `fetchLibraryTracks` `onProgress` signature is now `(loaded, total, tracksSoFar: Track[])` — partial track list streamed to the LCD.

---

## Performance Optimizations (Tier 1–2, 2026-07)

Key performance work documented in `docs/audits/2026-07-01-perf-filtering-audit.md`:

### DSP worker pool (`analysisClient.ts`)
Single worker replaced by a pool (`POOL_SIZE = clamp(1, hardwareConcurrency - 1, 4)`). All workers share one global `pending` map keyed by `reqId`, so responses route correctly regardless of which worker handled the request. (Round-robin posting was later replaced by a priority queue — see Phase 2.)

### Cross-pass deduplication (`lib/analysisShared.ts`)
One shared decode context (now a 44.1 kHz `OfflineAudioContext`, `getDecodeContext`) and an in-flight `Set` (`beginAnalysis`/`endAnalysis`) prevent the active-queue and background passes from double-analyzing the same track.

### Background analysis bulk key check (`useBackgroundAnalysis`)
One `getAllKeys()` call (new `featureCache` export) replaces N serial `getFeatures` round-trips to determine which tracks are uncached.

### `featureCache` connection caching
`openDB()` caches the IDBDatabase promise at module level (reset to null on open error for retry), avoiding repeated open calls.

### `PlaylistController` imperitive state reads
`applyAll` reads store state via `usePlayerStore.getState()` (empty dep array — stable callback) and passes the memoised `getTapeNormalizer(...)` to `orderByFilters`. (It used to call `buildNormalizer` on every slider tick — ~12 ms at 10k tracks; now a tick is ~0.08 ms.)

### `CassettePlayer` granular selectors
Replaced whole-store destructure with per-field Zustand selectors. LCD extracted to `TrackDisplay`.

### `CassetteCarousel` memoization
`CassetteItem` wrapped in `React.memo`. `usePreviewAnalysis` `idKey` memoized.

### `useAssetPreloader` eager preload
Eagerly preloads all player, cassette, scene, and auth images during the loading screen. `GenreBackground` prefetches the focused + ±1 ring-neighbor backgrounds for instant wipe transitions.

### Vite build (`vite.config.ts`)
- `build.rollupOptions.output.manualChunks` vendor split: `react`/`framer`/`lottie-react`/`zustand` into separate chunks.
- `resolve.alias` maps `lottie-web` → `lottie_light.min.js` (tree-shaken build).
- `optimizeDeps.exclude` keeps three's `KTX2Loader` out of dev pre-bundling: it finds its Basis transcoder next to itself (`new URL(…, import.meta.url)`), which would 404 from `.vite/deps`. The build emits the transcoder as hashed assets (js 15 KB + wasm ~250 KB compressed) on its own.
- MusicKit CDN `<script>` in `index.html` has `defer`.

---

## Dev Commands
```bash
npm run dev      # start dev server (http://localhost:5173)
npm run build    # production build
npm run check:token  # token signer + client token checks (Node type stripping)
npm run check:side   # side math + store migration checks
npm run check:keys   # keyboard rules checks
npm run encode:tape-art  # re-encode the 3D tapes' KTX2 artworks after changing a body webp
```
DEV only: `?ktx2=off` puts the webp artworks on the GPU as before (A/B checks). `?side-ms=<ms>` shortens every side (e.g. `/?try&side-ms=90000` = 3 previews a side; `/?side-ms=600000` = 10-minute sides signed in).

---

## Phase 3 — Visual Redesign (In Progress)

### Asset Pipeline
All player and cassette images are Figma exports stored **locally** in `src/assets/` and imported via Vite module imports in `playerAssets.ts` and `cassetteAssets.ts`. They no longer depend on expiring Figma CDN URLs.

**Player assets** (`player-*.svg/.png`): 32 files — player body, buttons, reels, volume slider, tape type selector, etc.
**Cassette assets** (`cassette-*.svg/.png`): 14 files — TDK-style cassette body layers.

Most assets are SVG (vector exports from Figma). Five are PNG (rasterized exports).

To re-export after a Figma design change:
1. Use the Figma MCP `get_design_context` on the updated node to get a fresh asset URL
2. `curl -o src/assets/<filename> "<url>"` — file command will tell you if it's SVG or PNG
3. Rename to `.svg` or `.png` accordingly — no code changes needed

Figma file: `8Q9h4JkKgL8ota7JdW7qrX`, main player node: `40:1219`.

### Critical: SVG url(#id) in CSS background-image (Chrome bug)
SVGs exported from Figma use internal `url(#id)` references for gradients and filters (e.g. `fill="url(#paint0_linear_0_193)"`). When an SVG is used as CSS `background-image: url(file.svg)`, Chrome resolves `url(#id)` against the **page document** instead of the SVG file — all gradients and filters silently fail, rendering the layer transparent.

**Fix**: Use stacked `<img src={url}>` elements instead of CSS `background-image`. Each `<img>` loads the SVG as its own document where `url(#id)` resolves correctly.

This is why `ct-swapable` in `CassetteTapeBody.tsx` renders as a `<div>` containing absolutely-positioned `<img>` elements (one per layer) rather than a single `<div>` with a multi-layer `background-image` inline style. The positioning math is identical — `left/top/width/height` via `calc(var(--cw/ch) * fraction)` — just applied as img styles instead of background-size/position.

**Important:** Some Figma layers carry a 180° flip internally. When exported the flip is baked into the PNG pixels. If a CSS `transform: rotate(180deg)` is also applied in code, the asset double-flips (inner shadows appear on wrong side). Fix: remove the flip from the Figma layer first, re-export, then remove the CSS transform.

### Figma coordinate conversion
- Canvas origin: `(451, 354)` — subtract from Figma absolute coords to get player-relative position
- Player size: `865 × 551 px`
- Bottom-anchored elements: `player_y = canvas_h - bottom - height - 354`

### Button Press Animation
Transport buttons have a layered structure inside `.np-btn-slot`:
1. `.np-btn-offset` — always-visible depth layer behind the button (represents physical thickness). `transform-origin: top center` so it compresses upward on press.
2. `.np-btn-inner` — the moving button cap. `transform-origin: top center`, `scaleY(0.85) + translateY(3px)` on press.
3. `.np-btn-gradient` — overlay image that fades in to `opacity: 0.6` on press (`mix-blend-mode: multiply`).

Press state is tracked via `pressedBtn` state + `np-btn-slot--pressed` CSS class on the slot.
Spring easing: `cubic-bezier(0.34, 1.9, 0.64, 1)` at 180ms for a physical bounce feel.

### Play / Pause Toggle Behaviour
- **Play**: latches pressed while `playbackState === 'playing'` OR `'paused'`. Clicking while playing calls `music.stop()` (not pause) to avoid accidentally latching the pause button.
- **Pause**: latches pressed while `playbackState === 'paused'`. Clicking while playing pauses; clicking while paused resumes. Both play + pause can appear pressed simultaneously.
- **No-flicker rule**: `onMouseUp` only clears `pressedBtn` when the current state is the *source* state (e.g. pause button's mouseup clears only when `playbackState === 'paused'`). Otherwise the state machine transition takes over before pressedBtn is cleared.

### setQueue / play() sequence (updated finding)
Do NOT call `music.stop()` before `music.play()` after `setQueue`. `setQueue` resets internal state — an explicit `stop()` puts MusicKit into an invalid state, causing "play() called without stop/pause". Call `music.play()` directly.

### Audio Filter (useAudioFilter)
`createMediaElementSource` is attempted 300ms after `isPlaying` becomes true (delay lets MusicKit finish its own audio setup). Never permanently blocks on error — retries each time `isPlaying` transitions. Detects element swaps between tracks via element reference comparison.
MutationObserver approach was tried but broke MusicKit's DRM init by firing during `setQueue`. The 300ms delayed `isPlaying` trigger is the correct approach.
Element selection uses `document.querySelectorAll('audio')[0]` (not `querySelector`) so the list can be inspected for debugging.

### Play button loading latch (`pendingPlay`)
MusicKit fires state transitions in this order on first play: `playing → waiting → loading → playing`.
The transient `playing` event clears any "button pressed" flag, then `waiting/loading` drops `playbackState` to `'loading'`, leaving the button unpressed during buffering.
Fix: `pendingPlay` boolean state in `CassettePlayer`.
- Set `true` in `handlePlay` (when not resuming from pause)
- Re-set `true` whenever `loading` or `waiting` state fires (re-latches after the transient `playing`)
- Cleared only when a stable `playing` state fires, or explicitly on Stop/Eject
- Play button pressed condition: `pressedBtn === 'play' || pendingPlay || playbackState === 'playing' || playbackState === 'paused'`

### In-bay cassette sizing
`.np-cassette-in-bay .cassette-body` must use `--ch: 220px` (fixed player-coordinate pixels).
Do **not** multiply by `--player-scale` — the parent `.np-player-wrapper` already applies `transform: scale(--player-scale)`, so multiplying again double-scales the cassette relative to the back tape image.
Position `left: 39px; top: 11px` is correct (centres the 330×220 cassette over the 350×220 back tape).
Do NOT add `transform: translate(-50%, -50%)` — Framer Motion overrides `transform` on `layoutId` elements for the fly-in animation.

---

## Cassette Insert FLIP Animation

### Overview
When the user clicks "Insert Tape", the selected cassette animates from its lifted carousel position into the player's tape bay via a manual FLIP animation (no Framer Motion `layoutId`).

### Implementation
1. **Source rect capture**: Before the lift starts, `[data-insert-target]` (the `.cassette-item` wrapper) is measured for `liftY`. After the 500ms lift animation, `[data-flip-source]` (the `motion.div` that includes the translateY) is measured for the FLIP source rect and stored in `playerStore.insertSourceRect`.
2. **Target rect + FLIP**: In a `useLayoutEffect` in `CassettePlayer`, the bay element (`bayRef`) is measured. Center-based dx/dy are computed (not top-left), and `bayX`, `bayY`, `bayScale` motion values are set to the delta, then animated to 0/0/1.
3. **Carousel instant exit**: `carousel-wrapper` exits with `transition: { duration: 0 }` so it disappears the moment `isInserted` becomes true, avoiding overlap with the FLIP.
4. **Easing**: `{ duration: 0.3, ease: [0, 0, 0.58, 1] }` — pure ease-out.

### Key values
- Source scale baked in at 1.1 (`bayScale.set(1.1)`)
- `bayY` offset: `sourceCY - targetCY + 97` (empirically tuned for the visual center of the tape bay)
- `data-flip-source` on the `motion.div` (includes lift transform), `data-insert-target` on the static `.cassette-item` wrapper

### Known issue — ct-reel compositing
During the FLIP animation, the reel images (visible through the cassette window) temporarily disappear and reappear when the animation ends. Root cause: `np-cassette-in-bay` gets a GPU compositing layer from Framer Motion's transform. Within that layer, the transparent PNG cutout in `ct-swapable` can fail to composite correctly against the reel images below it. Attempted fixes: CSS animation → Framer Motion motion values → rAF-driven `style.transform` → `will-change: transform` on `.np-cassette-in-bay .ct-body`. Issue is pending a Layers panel inspection in Chrome DevTools to confirm which element is being unexpectedly promoted.

### Reel animation
CSS `animation: ct-spin-cw` was replaced with a `requestAnimationFrame` loop in `CassetteTapeBody` that directly sets `img.style.transform = rotate(Xdeg)`. This avoids CSS animation's implicit GPU layer promotion. When `reelSpeed === 0` (always during FLIP), the transform is cleared entirely so no compositing layer is created on the reel elements.

---

## Scene Background System

### Overview
A full-screen background layer rendered behind all UI, with per-cassette/genre background image and decorative PNG objects positioned around the player.

### Files
- `src/assets/background/background-generic.webp` — generic background
- `src/assets/background/object-generic-1.webp` — decorative object 1
- `src/assets/background/object-generic-2.webp` — decorative object 2
- `src/assets/background/object-generic-3.webp` — decorative object 3
- `src/components/SceneBackground.tsx` — renders the background + 3 objects

### CSS structure
```css
.scene-root   /* position: fixed; inset: 0; z-index: 0; pointer-events: none */
.scene-bg     /* position: absolute; inset: 0; background-size: cover */
.scene-obj    /* position: absolute; bottom: 0; width: auto */
.scene-obj-1/2/3  /* individual positioning per object */
```

### Scaling
Objects use `calc(var(--player-scale, 1) * Xpx)` for `height` so they resize proportionally with the player on every viewport size. `--player-scale` is set by `usePlayerScale()` in `App.tsx` as `(window.innerHeight * 0.5) / 530`.

### Positioning pattern
Each object has `left`/`right`, `top`, `bottom: auto`, `height` (player-scale relative), and `rotate` properties. Horizontal offset combines a viewport-percentage and a player-scale-relative offset:
```css
left: calc(60% + var(--player-scale, 1) * 410px);
```

### App header
Updated to `background: rgba(0,0,0,0.45)` with `backdrop-filter: blur(8px)` so the background image shows through.

---

## Cassette Body System

### Flattened WebP approach
The cassette body (`ct-swapable`) is rendered as a single pre-composited **WebP** image instead of stacked SVG `<img>` elements. This reduces DOM nodes, eliminates per-cassette layer compositing overhead, and fixes the Chrome `url(#id)` gradient resolution bug. All raster cassette bodies, genre backgrounds, and scene/auth images were converted from PNG/JPG to WebP (~16.6 MB → ~4.4 MB).

The tape layer stack is: **reels** (SVG, behind body) + **body** (WebP, `ct-swapable`) + **sticker** (genre label, on top). The old `.ct-window` overlay layer has been removed — the window cutout is already baked into the flattened body WebP.

(The old neutral `cassette0-body-flat.webp` loading-screen body was removed with the 2D loading tape.)

To regenerate the flat WebP after a Figma design change:
```bash
node scripts/flatten-cassette-body.mjs
```
Script reads SVGs from `src/assets/tapes/`, composites them at 2× (1100×684px) using `sips`, and writes `cassette-body-flat.webp`.
Then run `npm run encode:tape-art` so the 3D tapes' GPU-compressed copy (`src/assets/tapes/ktx2/`) matches.

### Genre → style mapping
`src/assets/tapes/cassetteAssets.ts` is the single source of truth for which body PNG each genre uses:
```ts
export const genreBodyMap: Record<string, string> = {
  'Rock':       cassette1,
  'Hip-Hop':    cassette2,
  ...
}
```
**Only edit this file** to reassign styles. All 8 genres have a dedicated flattened body WebP (`cassette1`–`cassette8`): Rock→1, Hip-Hop→2, Electronic→3, Reggae→4, **Folk→5**, **Classical→6**, **Jazz→7**, **Pop→8**. (Classical/Folk were swapped; Jazz/Pop moved off shared styles onto `cassette7`/`cassette8`.)

### Door SFX (`useDoorSFX`)
Two one-shot sounds wired into the door animation `useEffect` in `CassettePlayer`:
- `SFX-kassette-tape-door-openning.aac` — fires immediately when `isInserted` becomes false (eject)
- `SFX-kassette-tape-inserting.aac` — fires after 300ms when `isInserted` becomes true (aligned with FLIP end + door close)

---

## Mixtape Filters UI (Phase 3)

`PlaylistController` — titled **"MIXTAPE FILTERS"** (renamed from "Playlist Filters").

### Layout & container
`.pf-container`: `backdrop-filter: blur(20px)`, `background: rgba(255,255,255,0.1)`, `border-radius: 36px`, `box-shadow: 0 12px 12px rgba(0,0,0,0.25)`, `padding: 20px 24px`.
Header (`.pf-header`) is a row: a left `.pf-header-titles` column ("MIXTAPE FILTERS" 24px Afacad 700 with the "N upcoming tracks analyzed" line **stacked below it**, Afacad 12px/400, dimmed) + the subgenre dropdown on the right.

### Custom slider
Each filter uses `.pf-slider-track` (glass pill) containing a native `<input type="range">` styled with `appearance: none`.
- Fill + thumb: brand red `#E20025` (matched to the Insert Tape button). `--pf-fill` inline var drives the fill %. **Any** (no target) = neutral track + hollow thumb (`.pf-slider-track--any`); the header shows the value ("Any" or the number) and a `.pf-reset` × button.
- `.pf-slider-rail` also draws the match band (`.pf-band`, `--pf-lo`/`--pf-hi`) and the playing track's tick (`.pf-marker`, `--pf-pos`).
- Filter label: Afacad 700, 20px. End labels (Slow/Fast etc.): Afacad 400, 14px, pulled ~6px closer to the slider.
- Disabled (grayed, `pointer-events:none`) until ≥5 upcoming tracks are analyzed.

### Subgenre multi-select (`SubgenreSelect.tsx`)
Custom checkbox dropdown (native `<select>` can't do checkboxes) in the header's top-right; **opens upward** (`bottom: 100%`).
- Options = distinct `genreNames` across `currentCassette.tracks` (the FULL cassette), sorted; "All" is added by the component. Closes on outside click. Pill label shows `All` / the single name / `N subgenres`.
- Selection is a `string[]` in `PlaylistController` (empty = All). Resets to All on cassette change (adjust-state-on-render pattern, not an effect).

### Filtering logic (`applyAll`)
Rebuilds the upcoming queue via `rebuildQueue` (appleMusic.ts): the listening history is kept, candidates come from the pool minus heard tracks, optionally filtered to tracks whose `genreNames` intersect the selected subgenres (ANY match), then ordered by `orderByFilters` with the tape normalizer. An unchanged order is left alone (no stale-window flag).
- **Pool:** always `baseQueue` — the WHOLE tape, shuffled once per insert — so "All" and any subgenre selection reach every track in mixtape order. Options come from the full cassette.
- **"Now" refresh before the first Play:** ANY filter change (slider drag OR subgenre change) while stopped AND nothing has played since insert (`playerStore.playedIds` empty — filled on `nowPlayingItemDidChange`) rebuilds the WHOLE queue and resets `currentTrackIndex` to 0, so the NOW track reflects the new filters; the next Play re-syncs MusicKit via `playQueueFrom`. After that (playing, paused, or STOP mid-tape) `rebuildQueue` in `appleMusic.ts` keeps the heard history + the current track, excludes heard tracks from the candidates, and returns tracks skipped over unheard to them. (It used to key on `playbackState === 'stopped'` alone, so STOP mid-tape and each 20-track window end restarted the tape and brought heard tracks back.) Filter changes never trigger a MusicKit re-sync directly (avoids thrash). The live re-sort passes `keepNow`, so it never rebuilds the NOW track.
- **Mid-play re-sorts apply at the next track boundary (`queueDirty`):** a re-sort while playing/paused sets `playerStore.queueDirty` (MusicKit's internal 20-track window still holds the old order). At the next `nowPlayingItemDidChange`, MusicKit's remaining window (from the track that just started) is compared with what `playQueueFrom` would load from our intended next (`queueWindowIds` / `windowInSync`); on any difference the window is re-issued via `playQueueFrom` (a stale track plays only for a beat; if the right track started but later ones are stale, it restarts within a fraction of a second). Comparing only the track that started missed re-sorts that left the next track unchanged. `playQueueFrom` clears the flag, so manual next/prev/play never trip the boundary path. The LCD NEXT line shows MusicKit's actual internal next while playing, EXCEPT when `queueDirty` — then it shows our sorted queue's next (which the boundary re-sync will enforce), so the display updates live during slider drags.

---

## Typography
Two web fonts loaded from Google Fonts in `index.html`:
- **Kode Mono** (400/700) — the player + LCD aesthetic ONLY: `.np-*` (LCD screen title/artist, dB numbers, player label/logo text, transport-button captions, tape-type selector). Do not change these to a sans face.
- **Afacad** (400/500/600/700) — everything else (general UI + playlist filters): the carousel title, Insert Tape button, Sign Out button, and all `.pf-*` text. Afacad's heaviest weight is **700** (no 900).

Montserrat was fully removed during the Afacad switch.

---

## Tape-Selection Backgrounds (Phase 3)
Spec: `docs/superpowers/specs/2026-06-30-genre-backgrounds-design.md`. Component: `src/components/GenreBackground.tsx`; genre→photo map + `getWipeDirection` in `src/assets/background/genreBackgrounds.ts`; photos `src/assets/background/tape_back_<genre>.webp` (note `Hip-Hop→hiphop`, `Electronic→electro`). `GenreBackground` prefetches the focused + ±1 ring-neighbor backgrounds for instant wipe transitions.

Replaces the old blur/white carousel overlays. Behaviour:
- Full-screen per-genre photo (z-index 20, above the player, below the carousel at 30) with a dark scrim for legibility.
- **Diagonal directional wipe** on tape change: an incoming photo layer animates a 4-vertex `clip-path` (constant vertex count so Framer interpolates without jumps); direction from `getWipeDirection` (shortest path around the ring; wrap last→first reads "right"). `SLANT` controls the diagonal angle. Duration 0.3s.
- **Mouse parallax**: the photo layer is scaled `PARALLAX_SCALE` (1.1) and translated up to `±MAX_SHIFT%` (3%) opposite the cursor, spring-smoothed. Scale overflow (5%) > shift (3%) so an edge can never be exposed. Scrim sits outside the parallax wrapper.
- **Blur + scrim are CSS-variable driven** (see debug panel): `.genre-bg-photo` uses `filter: blur(var(--genre-bg-blur, 2px))`; the scrim is a **uniform black** layer with `opacity: var(--genre-bg-overlay, 0.4)` (0 = transparent … 1 = solid black — replaced the fixed gradient so the darkness spans the full range).
- Fades out (0.4s) on insert, gated on `!isInserted && !isInserting`.
- **Critical:** ref bookkeeping (`prevIndexRef`/`prevSrcRef`) lives in the effect body, NOT inside the `setLayers` updater — StrictMode double-invokes updaters in dev and would collapse every wipe to "right". Layer prune keys on the stable `layer.id`.

### Background debug panel (`BackgroundDebug.tsx`)
Dev tuning tool, bottom-right ⚙ in the tape-selection state only. Popup with two sliders that live-drive the CSS vars above — **Blur** (0–20px) → `--genre-bg-blur`; **Dark overlay** (0–100%) → `--genre-bg-overlay`. Values persist to `localStorage` (`kassette-dbg-blur`, `kassette-dbg-darkness`).

### Carousel header
Stacked column centered above the tapes (`.carousel-header`, fades with the carousel on insert):
- **`.carousel-title`** — "CHOOSE YOUR GENRE", small uppercase Afacad 600 label.
- **`.carousel-genre`** — the focused tape's genre in big (6rem Afacad 700, uppercase), fading on each tape change (keyed `motion.span`).

### Button hovers (unified)
- **Insert Tape** (`.insert-button`) — solid red `#E20025`, no border, Afacad 700 ~1.85rem uppercase pill. Hover: lighter red `#ff2a4c` + `scale(1.06)` (overshoot ease) + shadow softens (`0 6px 18px` → `0 16px 38px`, lower alpha).
- **Nav arrows** (`.nav-arrow`) — full circles (`3.85rem`), flex-centered glyphs (3rem); `‹`/`›` optically re-centered via inner-edge padding on `:first-child`/`:last-child` + 2px `padding-bottom`; `gap: 1.25rem`.
- **Nav arrows + Sign Out** share the Sign Out glass fill (`rgba(255,255,255,0.12)` + `backdrop-filter: blur(20px)`) and one hover: brighten to `rgba(255,255,255,0.24)` + `scale(1.06)`.
- **Carousel drag fixes** — `dragMomentum={false}` so hard flicks snap deterministically; `onDragStart` stops any in-flight snap animation; cassette `<img>`s use `draggable={false}` + `-webkit-user-drag:none` to stop the native image-drag ghost.

### Player logo & chrome
- Player logo (`.np-logo`, bottom-left) is now a single `src/assets/misc/logo.svg` (`width:120px; left:17px; top:465px`), replacing the old 3-stripe (reel-icon + KASSETTE text) composite.
- **Top nav bar removed** (`.app-header`/`.app-logo` deleted). Sign Out is now a floating `.signout-btn--floating` (`position:fixed`, top-right, `z-index:40`): bigger uppercase Afacad pill (`border-radius:9999px`) with a strong `backdrop-filter: blur(20px)` translucent fill.

---

## Auth Screen (Phase 3 — Figma node 49:2)
Full-bleed diagonal layout (assets in `src/assets/auth/`, exported via Figma MCP):
- **Left**: diagonal red gradient panel (`auth-red-back.svg`, `#E20025→#FF2937`) at `.auth-red` width 54%. On top, `.auth-content` (centered in the red at `left:27%`) holds the Kassette wordmark, the big uppercase Afacad headline "ANALOG SOUL FOR A DIGITAL STREAM", body copy (`#2f0004`), and the connect button.
- **Right**: concrete `auth-background.webp` (opacity 0.4 + white top gradient) with the `auth-tape.webp` cassette-and-pencil hero centered in the right half; the tape **levitates** (5s ease-in-out) and its shadow (`.auth-tape-shadow`, anchored in `.auth-tape-wrap`) shrinks/fades in sync.
- **Connect button** (`.auth-button`): white pill, red text, hover = lighter + `scale(1.06)` + softer shadow. Label is **"CONNECT WITH  MUSIC"** — an inline Apple-logo SVG (`fill: currentColor`) sits between "with" and "Music" since Afacad has no Apple glyph.
- Sizing is responsive via `clamp()`/`vw`. Auth+reload flow unchanged (see the 403 fix note below).

### Pre-auth intro loader (`AuthIntro.tsx`, lottie-react)
Shown over the auth screen on first load and after Sign Out (App `introDone` state):
1. Full-red diagonal cover (`auth-red-back.svg` sized `116vw × 215vh` — same 54:100 ratio as `.auth-red` so the **diagonal angle matches**, scaled to cover the screen) with `logo_loading` Lottie centered, looping. A `loading_tape_back.webp` cassette shell fades in behind the Lottie; TV scanlines (`.auth-intro-scanlines`) overlay the loader.
2. Meanwhile the auth assets preload (`new Image()`), with a 6s safety timeout.
3. When ready, the loading loop finishes then swaps to `logo_reveal` (played once).
4. On reveal complete: the Lottie **fades + scales to 2×** (ease-out), then the red cover **slides left** (diagonal wipe) revealing the auth screen; then it unmounts.
- **Lottie color note**: `logo_reveal` shipped with grayscale (white→black) gradient stops on the mark; recolored per shape layer to brand — Shape Layer 7 `E20025→FFFDBC`, "top and bottom 2" 3-stop `FFFDBC→E20025→FFFDBC`, Shape Layer 4 `EC585A→FFFDBC`. `logo_loading` uses solid fills (no gradient).

## VHS Effect
Two independent effects, both authored in this session:
- **Overlay** (`VhsOverlay.tsx`) — **app-wide** (rendered at App root, `z-index:60`, `pointer-events:none`). Pure CSS/SVG layers: SVG-turbulence grain, colored glitch tear-bands, fine scanlines, vignette, flicker. Every value is a CSS var (`--vhs-*`) so it's tunable. (Was originally WebGL — dropped because repeated HMR exhausted the browser's WebGL context limit, breaking shader compiles.)
- **Displacement** (`AuthScreen` only) — real pixel warping via SVG `feDisplacementMap` (`colorInterpolationFilters="sRGB"` — critical, else mid-gray linearizes and offsets everything):
  - `#vhs-global` — gentle always-on wobble on the base `.auth-stage`.
  - `#vhs-shift` — strong displacement on a **duplicated** `.auth-stage--glitch` copy, revealed only inside a horizontal band via `clip-path` (`--vhs-band-top`/`--vhs-band-h`). The band's position + thickness are driven by a **JS random state machine** in AuthScreen (move/hold/reverse/slip-off-screen) via rAF. Kept auth-only: the band needs a duplicated static copy and a full-app displacement filter would break the player's glass panels + offset click targets.
- **Params + debug**: `useVhsParams` (shared hook) writes CSS-var params to `:root` and exposes SVG-only params (displacement scale/roughness, band speed/thickness min-max) to AuthScreen; persists to localStorage. `VhsDebug` (📼, bottom-left) is the tuning panel for all of them.

## Key finding — 403 on library load right after connect
In the session where the user just authorized, MusicKit's `api` pipeline doesn't attach the Music User Token to `/v1/me/library/*` requests (immediate fetch → 403; re-authorizing in-session doesn't help — only a full page load does). Fix: `AuthScreen.handleConnect` calls `window.location.reload()` right after `authorize()` — the token is already persisted, so the reload restores the session via the known-good path.

`handleConnect` also temporarily wraps `window.open` to CENTER MusicKit's auth popup in the viewport (MusicKit calls `window.open` internally; we inject calculated `left`/`top` into the features string before restoring the original `window.open` in a `finally` block).

---

## 3D Loading Tape
Spec: `docs/superpowers/specs/2026-11-27-loading-tape-3d-design.md`. The post-auth loading screen's tape is a procedural three.js + `@react-three/fiber` cassette (`LoadingTape3D.tsx` + `tape3d/`). It started as an experiment behind a dev 2D/3D toggle; once adopted, the 2D tape (`LoadingTape.tsx`, `cassette0-body-flat.webp`) and the toggle were removed.
- **Lazy chunk:** `LoadingTape3D` is `React.lazy`; three.js lives only in that chunk (~260 KB gz), never in the main bundle. `main.tsx` starts fetching it at boot (also on the pre-auth visit, so the post-connect reload hits HTTP cache).
- **Failure-safe:** `LoadingScreen`'s `TapeBoundary` catches a WebGL-context or chunk-load failure and renders the empty 495×330 slot instead of unmounting the app; the screen still exits normally.
- **Preview without auth:** `http://localhost:5173/?tape-preview` (dev only — `import.meta.env.DEV` gate in `main.tsx` drops it from prod builds) renders the real `LoadingScreen`, held open, with sample tracks + fake features and a looping progress.
- **Model** (`tape3d/`): mm units, 100×63×8 (real tapes are 12 mm; 12 and 9.6 both read too chunky on screen). ONE solid extruded shell with through-holes — hubs/packs inside are only ever seen through holes, so the shell needn't be hollow — plus a hairline seam ring (two extruded halves met in a deep V-groove). Front mouldings (label rim, reel plateau, head trapezoid raised 1.5 mm and running flush into the bottom edge), Phillips screws, hubs with teeth, tape packs whose radii trade area as `progress` grows, smoky window glass, LCD (TrackScreen's layout redrawn into a `CanvasTexture` in Kode Mono), wordmark (auth-logo.svg rasterized), cream loading bar. `TapeLook` (`shellColor`, optional `shellMap`, `roughness`) is the hook for per-genre tapes.
- **Curves are pre-sampled by radius** (`arcTo`/`circle` in shapes.ts, `curveSegments: 1`): three's `absarc` gives every arc 2×curveSegments points regardless of size — one tape was 218k triangles, now ~56k with both faces (≈3 ms/frame at 1710×1380 incl. shadow pass; 120 fps on a ProMotion Mac).
- **Lighting:** procedural env map (emissive panels → PMREM, camera-side gradient wall for a sliding sheen), shadow-casting spot key (falloff = face gradient), weak fill, `NeutralToneMapping` (keeps the brand red from going orange). Inside parts get low `envMapIntensity` because IBL has no occlusion.
- **Motion:** the old 2D tape's framer drift (x/y/rotate keyframes + periods) is reproduced in `useFrame`. Group nesting: `drift` (x/y/z-rot) → `tilt` (hover, screen-space) → `spin` (drag quaternion) → model.
  - **Hover tilt** is measured from the TAPE's centre (canvas rect), full 16° at `TILT_RANGE_PX` = 380 px; off under reduced motion; paused while dragging.
  - **Drag-to-spin:** pointerdown on an invisible box hit-handle (one box to raycast, not ~50k triangles) → window pointermove rotates `spin` about the parent's X/Y axes (`rotateInParent`, so it always turns the way the cursor moves), 540 px per turn. Release keeps a decaying fling; after `SETTLE_AFTER` (2 s) of calm it slerps back to front. Canvas wrapper is now pointer-active (`touch-action: none`).
  - **Side B + edges:** the face mouldings render twice (`face('A')`, `face('B')` = same layout turned 180° about Y); side B has a printed "SIDE B" label (`makeBackLabelTexture`) instead of the LCD/bar; the bottom edge has a head-openings decal with the tape across it.
  - **Shadow (`makeWallShadow`):** every frame the tape's real silhouette (only the hit box, on `SHADOW_LAYER`, drawn by an orthographic camera looking down −z) is rendered into a 128² target, separably gaussian-blurred (σ = 27.5 px, i.e. CSS `blur(55px)`), and used as the alpha map of a black plane 8 mm down / behind the tape. At rest it matches the old 2D `drop-shadow(0 40px 55px rgba(0,0,0,.5))` profile within ±0.01 alpha; spun, it follows the outline. Fades in with the concrete phase.
  - **Canvas overhang** is `PAD_X` 180 / `PAD_Y` 240 px around the 495×330 slot — tall enough that a tape spun on end plus its shadow never touches the canvas edge (was cropped at 180).
- `window.__tape3d` (dev only) exposes the R3F state for console perf checks.

## 3D Sign-in Hero
Spec: `docs/superpowers/specs/2026-11-27-auth-hero-3d-design.md`. The auth screen's hero photo (`auth-tape.webp`) recreated as an object users can play with: `AuthHero3D.tsx` (lazy). It started behind a dev photo/3D toggle; once adopted the toggle (and its `useDevFlag` / `DevFlagToggle` plumbing) was removed. The photo is still rendered underneath as the loading + no-WebGL fallback. Preview without signing out: `/?auth-preview`.
- **Shared with the loading tape** (`tape3d/`): `lighting.tsx` (studio env + key spot), `interaction.ts` (`useSpinInteraction`: hover tilt, drag-to-spin, fling, settle to a configurable `rest` pose, `anchor` = where the object sits on the canvas), `silhouetteShadow.ts` (blurred live silhouette on a `'wall'` or `'floor'` plane), `TapeModel` with `variant: 'plain'` (no LCD / bar / wordmark / screws) and `reelSpeed`.
- **Pose + framing were solved from the photo:** it's not straight-on — the pencil (175 mm) is ~85% in the image plane, the hub axis ~68%, the short side ~90% → the photo is 6 px/mm (in a 900-px copy) and shows SIDE B (local −z) with the pencil through the +x hub, tip toward the viewer. `REST_Z` / `REST_X_HINT` / `REST_ROLL` give the rest basis; a 13° FOV (long lens) matches its near-orthographic look. The canvas spans 40–100% of the stage (so a spun pencil isn't clipped; red panel + copy stay above it) and the scene is re-centred on the photo box (75% / 50%) with the camera distance derived from the photo's own sizing rule (`min(44vw, 1000px)`), so it lands on the photo at any viewport. Tune with a 50%-opacity photo overlay (see the session notes / design doc).
- **Pencil** (`tape3d/Pencil.tsx`): hex body with pinstripe texture, black dipped end, wood cone + graphite tip; ~58% of it on the eraser side of the hub, like the photo.
- **Springy ribbon** (`tape3d/TapeRibbon.tsx` + `ribbonPath.ts`): ONE strip that leaves the head opening, crosses IN FRONT of the visible face (left strand), drops into a loop + 2-turn helix coil, climbs back, drapes OVER the top of the pencil (hugging radius = pencil circumradius + 0.18, contact arc on the side that faces up in the photo's view — local −64° ≈ top; taut stiff runs on both tangents), straps around the cassette's +x end and runs BEHIND it, across the back face, into the opening (right strand) — as in the photo. Centripetal Catmull-Rom through nodes in tape-local (`'L'`) or rest-pose/photo (`'P'`) space; nodes with k = ∞ ride rigidly (head opening, pencil wrap), the rest are spring-damped toward their rest spot IN WORLD SPACE (ζ 0.28, 3 substeps) + a faint idle sway, so the loop/coil lag and swing when the object moves. `up: null` = "face the viewer" (width perpendicular to the path in the rest screen plane, rolled by `tw`°, sign-consistent) — explicit ups facing the camera render edge-on as a hairline. Geometry (420 samples × 2 verts) is rewritten in place each frame.
- **Floor shadow:** silhouette of the cheap proxies (tape box + pencil cylinder, on `SHADOW_LAYER`) from above, blurred, on a floor plane just under the photo's bottom edge; shrinks/fades as the object floats (5 s, 3% of the photo height, like the CSS float).
- **VHS glitch band:** the stage is rendered twice; only the base copy mounts the WebGL hero, the glitch copy shows `HeroMirror` — R3F `addAfterEffect` publishes each rendered frame (`lib/canvasMirror.ts`) and the mirror `drawImage`s it while the buffer is still valid.
- **Fallback:** the photo stays mounted underneath and only fades (`show3d`) once the 3D hero has drawn; `HeroBoundary` keeps the photo if WebGL / the chunk fails.
- **Chunks:** `vendor-three` (three + R3F, ~251 KB gz) is its own lazy chunk shared by both 3D components; `AuthHero3D` itself is ~4 KB gz. `main.tsx` warms both 3D chunks at boot.
- Measured: ~40k triangles, 120 fps (ProMotion) at 1440×900 with the VHS filters, mirror, ribbon sim and shadow passes running.

## 3D Genre Tapes
Spec: `docs/superpowers/specs/2026-11-27-genre-tapes-3d-design.md`. The 8 genre tapes are 3D in the carousel, in the player bay, and during the insert flight between them. Test without signing in: `/?player-preview`.
- **Looks (hybrid):** `TapeModel variant="genre"` + `tape3d/genreLooks.ts` (`useGenreLook`). Opaque designs: the genre's flattened artwork is projected onto both faces via a `uv1` channel (`addArtUV`; side B mirrored), edges/hole walls use a colour sampled from the artwork's shell margin, the sticker (`.ct-sticker` layout) is a canvas decal on side A (12 px/mm: ~0.9 MB of GPU memory each with mipmaps — 20 px/mm was 2.3 MB). Only the bay tape (`useGenreLook(c, { sideB: true })`) also builds the side-B sticker; the carousel and flight never show side B. **The artwork goes to the GPU compressed:** `loadArt` loads its KTX2 copy (`bodyArtKtx2`; Basis UASTC + Zstandard, mipmaps, 1116×700 — block formats need a multiple of 4 — encoded Y-flipped so it maps like the flipY'd webp) through ONE `KTX2Loader`, whose format support is read from a throwaway WebGL2 context (the canvases share the GPU, and `preloadGenreArt` runs before any exists); the texture is shared by the carousel, flight and bay canvases. It transcodes to ASTC 4×4 / BC7 / ETC2 EAC (alpha kept for the clear shells and `alphaTest`): 1.0 MB with mipmaps instead of 4.0 as RGBA. Any KTX2 failure falls back to the webp texture. The webp is still loaded: the 2D tapes show it and the shell is measured from its alpha. UASTC was chosen over ETC1S: same GPU memory, identical look (ETC1S blocks visibly on Pop's holographic streaks at 1:1), but ~5 MB of .ktx2 on a first visit vs ~1.4 MB. Per canvas: a carousel tape ≈ 1.9 MB (was 8.7 before the sticker + KTX2 work), bay ≈ 5.2 MB, flight ≈ 4.3 MB. Genre faces are FLAT — no mouldings, label rim, footage scale or 3D screws: the artwork prints its own (3D screws over printed ones never lined up).
- **Shell cut to each artwork (`artTemplate.ts` → `genreShell.ts`):** the 8 designs are NOT on one template (hub holes differ ±1 mm in position, 5.4–6.6 mm in radius; windows, outlines, bottom holes differ too). On load each artwork's alpha is measured (~20–40 ms): outline (traced, Douglas–Peucker), hubs (round holes: square bbox + ~π/4 fill, largest each side), window (bbox of the openings between the hubs — a printed glare streak can split it), other holes (traced). The shell is extruded from that, holes inset by the bevel (`GENRE_BEVEL`) so at the face they match the print and the rounded lip runs down INTO the hole; hubs/packs sit at the measured centres; art faces use `alphaTest` 0.5. Clear shells only cut the hub holes (the art alpha does the rest). Cached per artwork; the carousel canvas waits for all 8 (`preloadGenreArt()`) before replacing the DOM tapes, so nothing flashes grey. Before this, holes from the old red template showed light rings (the art's transparent pixels on an opaque face) and sat up to 1.7 mm off. Folk (`cassette5`, clear) and Pop (`cassette8`, holographic — iridescence) — keyed by ARTWORK in `CLEAR_ART`: hollow shell with single-surface see-through faces whose transparency is the artwork's own alpha (labels opaque, plastic ~50%), clear side walls, interior rollers / pressure pad / tape path placed where the artworks show them; no raised mouldings.
- **Lighting gotcha:** with the narrow stage lens every flat face reflects a near-axis light uniformly — a key near the view axis filmed dark printed shells grey (black → #9b948d). Stage key/fill sit well off-axis and art faces use low specular (`specularIntensity` 0.45, clearcoat 0.12): black now renders ≈ the artwork's black.
- **One light rig (`tape3d/stageLights.tsx`, `StageLights`)** for carousel, flight and bay (the hand-offs depend on identical lighting). Shadow frustum fitted tight: `follow` (bay, flight) rides with the tape (~0.06 mm/texel); the carousel fits the viewport's slab. The old fixed ±320 mm frustum stair-stepped the shadows inside the hub holes.
- **Shared model:** `TapeModel` builds geometry + common textures ONCE (`shared()`), never disposed (`dispose={null}` on its root), and clones materials per instance (own look + `opacityRef` fade). Also `speedRef` for live reel speed.
- **Carousel (`CarouselTapes3D`):** one full-screen canvas (`.carousel-3d`, z 30, below the Insert button at 31). **R3F sets `pointer-events: auto` on its own container** — every non-interactive canvas passes `style={{ pointerEvents: 'none' }}`, or this one (which stays over the player while a tape plays) swallows every click on the player. `CassetteItem` animates EXPLICIT Framer motion values (same targets/timings as before) and registers them + its layout box in `lib/tapes3d.ts` (`carouselItems`); each frame the 3D tapes copy them, so Framer stays the source of truth for drag / arrows / keyboard / selection / lift / exit. DOM tapes get `visibility: hidden` (`.carousel-wrapper--3d`) once the canvas has drawn; `Tapes3dBoundary` → 2D fallback. Focused tape tilts toward the mouse (up to 24°, full tilt 320 px from its centre). One silhouette shadow pass for all tapes (wall, 0 45px 60px .55). Frame callbacks: tapes at priority −1, the shadow pass at 0 (a POSITIVE priority would switch off R3F's auto-render). Canvas goes `frameloop='demand'` while a tape is inserted.
- **Stage projection (`tape3d/stage.ts`):** one world in mm over the viewport (a carousel tape = 100 mm at z 0, 12° lens). The flight and bay canvases render the SAME projection (via `camera.setViewOffset` for their rect), with the same lights — so a tape at the same rect is pixel-identical in any of them (measured mean |Δ| 1.4/255).
- **Insert flight (`FlightTape3D`) — under the door:** the flight is drawn INSIDE the player's bay layer (in `.np-cassette-in-bay--3d`, z 2 — below the door 10, hinges 11, door shadow 9), exactly where the 2D FLIP ran; drawn in the carousel canvas (z 30) it sat ON TOP of the door. Its canvas covers the whole viewport from inside the CSS-scaled player (offsets / size / `setDpr` divided by the player scale, re-placed every flight frame). Hand-offs, via `lib/tapes3d` state: insert → the carousel sets `flight {cassette, from pose, t0}` and parks a copy at the lifted pose → the flight canvas draws its first frame (`flightShown`) → the parked copy goes (~1 frame overlap, same pose) → 300 ms flight (old FLIP timing + ease) → `landed` → `BayTape3D` draws one frame, shows, sets `bayVisible` → the flight canvas unmounts. Mounted warm (hidden, demand, selected tape) while the carousel is up; unmounted while a tape plays (frees its full-screen buffer). Safety timeouts: parked 0.6 s, bay 0.8 s after landing. Dev knobs: `window.__flightSlowmo = 10`, `window.__keepFlight = true`.
- **Bay (`BayTape3D`):** canvas in the cassette's slot (`.np-cassette-in-bay--3d`, 354×220 player px — above the bay back, below the 2D reels / door / hinges). Mounted HIDDEN with the selected tape and `frameloop='demand'` before insert so it's warm (a cold canvas took ~0.6 s to show). `resize={{ offsetSize: true }}` — the player is CSS-scaled; measuring the scaled rect made R3F apply it as the CSS size and scale it twice. Reels follow playback incl. FF / rewind; packs wind with the position on the current side (see Side A / Side B — same number as the counter). At a flip it turns 180° about Y (eased over `FLIP.turnS`, drawn back 30 mm mid-turn so it stays inside its canvas; snapped on insert/eject); on side B the model's pack mapping (`1 − f`) and spin are mirrored so, as seen, the full pack starts on the right and the reels turn the same way. Side B shows the genre sticker with "B" (`stickerB`). No CSS FLIP in 3D mode; `BayBoundary` → 2D body (its sticker shows the side letter).
- **Perf (1440×900, DPR 2):** carousel ≈ 4.6 ms GPU + 1.7 ms JS per frame with 3 tapes on screen (~140k tris, ~480 draws). Chunks: CarouselTapes3D 5.6 KB, BayTape3D 2.2 KB (+ shared tape3d code), all warmed at boot; main bundle +1 KB gz.

## Side A / Side B + tape counter
Spec: `docs/superpowers/specs/2026-11-28-side-ab-counter-design.md`; plan: `docs/superpowers/plans/2026-11-28-side-ab-counter.md`. Each tape plays in sides like a C90; a 000–999 counter shows where you are on the side.
- **Sides along the mixtape** (`lib/tapeSide.ts`): a side is the run of consecutive songs from `sideStart` whose lengths fit in `sideMs` — 45:00 signed in, `demoSideMs` in try-it mode (⌈n/2⌉ × the longest preview: exactly two sides). It never cuts a song; a song longer than a side gets one to itself; a missing / zero length counts as 3:30. The side's last index (`sideEndOf`) is derived from the current queue, so a re-sort moves it; `applyAll` remaps `sideStart` (`remapSideStart`) in the same store update as the new queue. Position on the side = the side's songs before the current one + time into it (`sidePositionOf`; frozen as `endedPosMs` while ended) — it drives the counter, the 3D packs and the side's end.
- **End of a side** (`endSide` in CassettePlayer): the window's `completed` with no next song on the side, NEXT on its last song, or a stale `queueDirty` window that ran past the side's (re-sorted) end. It releases a held F.F / REWIND (`stopFF`, `cancelRewind`), stops (deferred one tick: called from `nowPlayingItemDidChange`, a `stop()` inside the event is undone by the player's own start that follows it), freezes the position, and clunks (`playEject`). While a side is ended, late player events are ignored: a state change shows stopped and stops the player again, a song change doesn't move NOW / NEXT or mark anything heard (PREV and the flip clear `sideEnded` before they start anything). The LCD shows `SIDE A · END`, `END OF SIDE A`, a blinking `PRESS PLAY TO FLIP` and `NEXT · SIDE B` (also on the side's last song). NEXT is ignored there; PREV replays the last song (and un-ends the side). PREV on a side's first song restarts it — never back onto the previous side.
- **The flip** (`flipTape` → `beginNextSide`): PLAY (or a media-key play) at a side's end, or AUTO-REV at once. Door opens (door sound) → at 350 ms the side switches (counter + packs to the start) while the bay tape turns → 850 ms door closes (insert sound) → 1200 ms the next side starts from the song after the old side. Every other transport input (buttons, arrows, media keys) is ignored while `flipping`; the timers are cleared on unmount. In a hidden tab it flips at once, silently.
- **The mixtape runs out** (no song after the side) or **the demo's side B ends**: `endSide` puts a fresh shuffle in `restartBase`; PlaylistController orders it into `restartQueue` by the current subgenres + targets — synchronously, through the `orderRestart` function it registers in playerStore (it owns the subgenre selection), which endSide calls at once, because a hidden-tab auto-reverse flips before any effect could run — and re-orders it on any filter change while ended (the side stays ended), so NEXT already shows what the flip starts. The flip calls `restartMixtape` (heard history cleared). Signed-out try-it visitors get the sign-up card at side B's end instead of an auto-reverse; "Keep listening" then PLAY flips and restarts the demo.
- **Counter** (`TapeCounter.tsx`): 88 × 24 dark screen at deck (720, 470) — opposite the logo (same right inset, centred on its height), its text kept near the main LCD's sizes (digits 11 px, labels 8 px) so it doesn't pull focus — with SIDE + letter and three digit cells; RESET (sets `counterMarkMs`) and AUTO-REV (LED, `aria-pressed`, persisted) printed above it. Reading = `counterUnits(pos/sideMs) − counterUnits(mark/sideMs)` wrapped to 0–999, where `counterUnits` is the packs' square-root curve scaled to 700 at a full side; the shown value chases the target (τ 0.12 s) so NEXT / PREV / the flip spin the wheels. Going back past a RESET wraps to 999.
- **Not persisted:** the side and counter (an insert starts side A at 000); AUTO-REV is.

## Keyboard control
Spec: `docs/superpowers/specs/2026-11-29-keyboard-control-design.md`. ← → choose a tape / skip songs; Enter inserts (only when the Insert Tape button shows); Space = PLAY from stopped or a side's end (start / flip), PAUSE while playing or paused, nothing while loading; S stop; E eject; hold F / R = holding F.F / REWIND (only while playing). A key runs the button's own handler with its press (`pressedBtn`, 150 ms flash; held for F / R) and click sound. Rules (`lib/deckKeys.ts`, checked): nothing with Cmd / Ctrl / Alt (browser shortcuts), on auto-repeat (except arrows), in a text field, behind an `aria-modal` dialog or the loading screen (`.ls-root`), or during the flip; a focused slider keeps its arrows; a **keyboard-focused** button / link / checkbox / control role keeps Space and Enter — but a merely mouse-focused one doesn't (Chrome leaves a clicked button focused: Space after clicking PLAY would otherwise press PLAY again = stop). `useDeckKeys` tracks that itself with `createFocusTracker` (lib/deckKeys, checked): the input mode flips to pointer on `pointerdown` and to keyboard on Tab, and focus arriving in pointer mode is pointer focus; coming back to the window (which re-fires `focusin` on the same element) keeps what it was, and clicking the already-focused control makes it pointer-focused. `:focus-visible` can't tell, because Chrome marks the focused element focus-visible on the key-down before any listener runs. A held deck key's auto-repeats are swallowed (`deckKeyRepeat` → `preventDefault`), or the browser would re-arm a mouse-focused button and press it on key-up. Handled keys `preventDefault`. A held F / R is also released on window blur / hidden tab. A second PLAY / Space while a start (`setQueue` + `play`) is in flight is ignored (`startingRef` in CassettePlayer, also around the flip's start): the store still says stopped until the player reports loading, and a second `setQueue` on top of the first is a MusicKit state-machine trap. Buttons carry `title` ("PLAY · Space") + `aria-keyshortcuts`.

## Try-it Mode (no Apple Music account)
Spec: `docs/superpowers/specs/2026-11-28-try-it-mode-design.md`; plan: `docs/superpowers/plans/2026-11-28-try-it-mode.md`. Visitors without Apple Music try the real app on 30 s previews of Apple's current top songs, then sign up.
- **Entry:** "Try it without an account" under the Connect button (`AuthScreen` `onTry`), or the shareable `/?try` (skips the intro, survives reload). Sign-in wins: an authorized visitor opening `/?try` gets their library and the param is dropped. `App.startTryMode()` → `setPlayerMode('preview')`, `musicStore.tryMode`, `LoadingScreen variant="demo"` ("LOADING TODAY'S TOP SONGS").
- **Tapes (`demoTapes.ts`):** `GET /v1/catalog/us/charts?types=songs&genre={id}&limit=50` with the developer token via plain `fetch` (no MusicKit). Rock 21, Hip-Hop 18, Electronic 7, Reggae 24, Classical 5, Folk 10 (Singer/Songwriter — no Folk chart), Jazz 11, Pop 14. Tracks: id = catalog id, `previewUrl` from the response (so `fetchPreviewUrls` answers them locally — no lookup, no `music.api`), `durationInMillis` 30 000, `"Music"` dropped from genreNames. A failed/empty chart is left out; none → demo error card (Retry / Connect). 10 s timeout. DEV: `?demo-fail=all|Pop,Jazz`.
- **Player (`previewPlayer.ts`):** `getMusicKitInstance()` returns the `PreviewPlayer` in preview mode, so CassettePlayer, `playQueueFrom` and the queue logic run unchanged. Demo queue items live in a separate `previewItems` map (never in `rawItemCache`, so never in a library snapshot). It emits MusicKit's state numbers (`lib/playbackStates.ts`): play → loading → playing; pause/stop; waiting while buffering; `nowPlayingItemDidChange` when an item STARTS (not on setQueue — playedIds must stay empty until the first Play); auto-advance; `completed` at the window's end. **`setQueue` silently resets to stopped** (else the following play() saw a stale 'playing' and Next/Prev loaded a clip without playing it). A failed clip is skipped; a load token drops stale async work; a NotAllowedError play ends in `stopped`, and CassettePlayer clears `pendingPlay` on `stopped` in preview mode (so Play never stays latched over silence). Only `waiting` maps to waiting — `stalled` (network quiet, buffered audio still playing) is ignored, and a late `playing` after a stop/pause is too. The element has `preservesPitch = false` so 8× FF chipmunks.
- **Real tape effects:** the `<audio>` has `crossOrigin='anonymous'` (previews send ACAO: *). `prime()` — called synchronously in every transport click via `primePlayback()` — builds element → low-pass (`CUTOFF`) → speakers and element → analyser (fftSize 256, −90…−20 dB). `useAudioFilter` passes LO/MID/HI to it; `useVUMeter(isPlaying, getAnalyser)` draws 12 log bands from the real spectrum, and the dB gauge uses their average linearly (signed in keeps the simulation and sqrt boost). FF/rewind act on `getPlaybackElement()`.
- **Sign-up path:** top-right "Get Apple Music" link + "Connect Apple Music" pill (`connectAppleMusic()` in appleMusic.ts — the shared centred-popup authorize flow; drops `?try` and reloads); an LCD "PREVIEW" tag (`TrackScreen` `tag`); at the end of side B (the demo tape is exactly two sides — `demoSideMs`) `playerStore.tapeEnded` shows the `TryCard` "Hear full songs from your own library" (Connect / Get Apple Music / Keep listening).
- **Phones:** `isPhone()` → a `TryCard` "Kassette is made for a bigger screen." (Copy link / Get Apple Music) instead of the demo. No phone layout yet.
- **Connected, but no music:** zero cassettes after a signed-in load → `TryCard` "Your library has no music yet" (Try the demo tapes / Get Apple Music / Sign out); the library-error card also offers Try the demo tapes + Get Apple Music. A signed-in demo keeps the Sign out pill and no end card; `handleSignOut` switches back to MusicKit first (the preview player's unauthorize is a no-op) and ejects the deck; `startTryMode` also starts from an empty deck. DEV: `?force-empty`, `?force-library-error`.
- **Analysis:** same passes on the ~400 demo tracks, cached in the same IndexedDB under catalog ids (a returning visitor's filters unlock at once).
- **Not covered by automated checks:** desktop Safari autoplay/Web Audio (the in-app browser grants autoplay), and MusicKit's script blocked (DevTools request blocking of `js-cdn.music.apple.com`).

## Phases
- **Phase 1** ✅ — Auth, genre cassettes, player controls, queue, VU meter, tape filter, SFX
- **Phase 2** ✅ — Preview-based audio analysis, BPM/energy/mood sliders, background analysis, smart queue sorting
- **Phase 3** 🚧 — Visual redesign: Figma-matched pixel-perfect UI, physical button animations, asset refresh pipeline, scene background system
