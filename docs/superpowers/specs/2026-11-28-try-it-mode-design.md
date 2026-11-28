# Try-it mode: design (2026-11-28)

## Intent
People who don't have Apple Music can't get past Kassette's sign-in screen today, so they never find out whether the app is worth signing up for. The try-it mode lets them use the real app (genre carousel, 3D insert, deck, Mixtape Filters) on 30-second previews of Apple's current top songs, with no account. Success is a visitor who plays a tape, plays with the filters, likes it, and then gets Apple Music and connects.

## Goals
- One click from the sign-in screen into the full experience: the 8 genre tapes, the insert flight, the deck and its transport/tape-effect controls, the Pace / Energy / Mood filters and the subgenre picker.
- Real music: each tape is filled from Apple's current top-songs chart for that genre, played as 30-second previews.
- The tape effects work for real on previews: LO/MID/HI filter audible, fast-forward chipmunk, rewind. The VU meter follows the actual audio in try mode.
- A clear, unpushy way to sign up: a "Connect Apple Music" pill, a "Get Apple Music" link, and a prompt when a demo tape ends.
- A shareable entry link: `/?try` opens straight into try mode.

## Non-goals
- No library, no saved tapes, no playlists, no persistence of anything except cached analyses (below).
- No hand-picked song list (decided: charts, see Approaches).
- No server or backend; the site stays static.
- No change to signed-in playback (MusicKit stays the player for signed-in users).
- No mobile layout (separate idea), no analytics.
- No per-track "Listen on Apple Music" links (no rule found requiring them for preview playback; revisit if Apple asks).

## Anti-goals (would make it a failure even if it "works")
- A demo that looks broken: silence, a stuck Play button, a 0:30 track length that reads as a bug, an empty carousel. A broken first impression is worse than no demo.
- Apple's sign-in popup appearing while trying.
- Any regression for signed-in users, or damage to their cached analyses.

## Constraints
- **Credential:** only the developer token (`VITE_APPLE_MUSIC_DEVELOPER_TOKEN`, already public in the client bundle). Catalog and chart calls work with it alone: `GET https://api.music.apple.com/v1/catalog/{storefront}/charts?types=songs&genre={id}&limit=50` with `Authorization: Bearer <token>`. Max 50 per page.
- **Storefront:** a signed-out visitor has none; use `us` for everyone.
- **Previews** are ~30 s AAC files on `audio-ssl.itunes.apple.com`, CORS-enabled (the analysis pipeline already fetches them). Routing an `<audio>` element through Web Audio needs `crossOrigin = 'anonymous'` on it, or the graph outputs silence.
- **Don't depend on MusicKit's script in try mode, at runtime.** It loads from Apple's CDN and may be slow or blocked; today `CassettePlayer` reads `MusicKit.PlaybackStates` directly, the catalog lookups go through `music.api`, and `loadCassetteQueue` calls `MusicKit.getInstance()`. Those runtime uses must not be needed in try mode. Page startup stays as it is (my call): `musickit.js` keeps loading with `defer` before the app, so a slow Apple CDN delays every page load as it already does today, and the "is this visitor already signed in?" check still runs after it. A *blocked* script fails fast, the app then starts unsigned, and try mode works without it. Making MusicKit load asynchronously would change the signed-in startup path, which the anti-goals protect.
- **The deck depends on MusicKit's state sequence** (see "Preview player"), especially the `pendingPlay` latch and `completed` auto-advance in `CassettePlayer.tsx`.
- **No test runner**; gates are `npm run lint` + `npm run build` + a live check.

## Approaches
**Content source (decided by Benjamin: A).**
- A. Apple's current top songs per genre (charts): fresh, popular, zero upkeep. Accepted trade-offs: the first impression isn't curated, some genre charts may be odd, and the filters stay locked for the first few seconds while the first tracks are measured.
- B. A hand-picked set with measurements shipped in the app: controlled first impression and instant filters, at the cost of light upkeep. Not chosen.

**Playback (decided by Benjamin: 1).**
1. **Our own preview player behind the MusicKit-shaped interface the deck already uses.** Chosen: it works every time regardless of how Apple's player behaves signed out or whether its script loads, and owning the audio makes the tape filter, FF/rewind and a real VU meter work, a better showcase than the signed-in deck. Cost: roughly 200–300 lines that must reproduce MusicKit's state events closely.
2. Let MusicKit play previews signed out. Least code, but developers report its preview-only mode misbehaving in v3 (ignored, or playing full songs), it may pop a sign-in prompt on Play, and it depends on Apple's script. Not chosen.

## Design

### Entry and exit
- **Sign-in screen:** a quieter secondary button under "Connect with Apple Music": **"Try it without an account"** (copy is a proposal; check in review). It is shown after the intro loader like the rest of the screen.
- **`/?try`** enters try mode directly (skipping the intro loader is the builder's call); reloading a try-mode page stays in try mode. Sign-in always wins: an already-authorized visitor opening `/?try` gets their normal signed-in app.
- **Loading:** reuse `LoadingScreen` with try-mode wording (e.g. "LOADING TODAY'S TOP SONGS / BUILDING YOUR KASSETTES") while the charts are fetched and the player images preload. My call, replacing my earlier "straight to the carousel" idea: the screen's image preload and `firstBackgroundUrl` gate exist for production latency, and skipping them would make the deck pop in on the live site. Typical length 1–2 s; its 3D tape LCD cycles through the chart songs.
- **Top-right pill:** "Sign out" becomes **"Connect Apple Music"** in try mode, running the same connect flow as the sign-in screen (authorize → reload). After the reload the visitor is signed in and the try flag is dropped.
- **End of a demo tape:** when the last preview of a tape finishes, a card over the player says **"Hear full songs from your own library"** with **Connect Apple Music** (primary), **Get Apple Music** (opens https://www.apple.com/apple-music/ in a new tab; Apple's page offers the free trial) and **Keep listening** (dismisses; the visitor can eject and pick another tape). Copy is a proposal.
- The "Get Apple Music" link also sits next to the Connect pill (small, text-style).

### Phones (decided by Benjamin: a "best on a computer" card)
Kassette has no phone layout, and a shared `/?try` link is often opened on a phone. On a phone, entering try mode (the sign-in screen button or `/?try`) shows a card instead of loading: **"Kassette is made for a bigger screen. Open this link on your computer to try it."**, with **Copy link** (copies the `/?try` URL) and **Get Apple Music**. Copy is a proposal.
- "Phone" = a coarse pointer and a short screen side under 768 px (my call); tablets get the normal try mode. Exact detection is the builder's call.
- The sign-in screen itself is not redesigned for phones (separate idea).

### Connected, but no music to fill tapes (decided by Benjamin: a friendly screen + the demo)
The success path ends at "connects", but someone who has just started Apple Music's free trial has an empty library, and an Apple ID without a subscription may fail to load a library at all. Today the first lands on "No cassettes to show" with only Sign out, the second on "Something went wrong".
- **Zero cassettes after a signed-in library load** (today's empty-state condition) → a friendly screen instead: **"Your library has no music yet"**, "Add songs or albums in Apple Music, then come back. Meanwhile, try the demo tapes." Buttons: **Try the demo tapes** (primary), **Get Apple Music**, **Sign out**. Copy is a proposal.
- **The library load fails** → the existing error card keeps "Try again" and gains **Try the demo tapes** and **Get Apple Music** (the failure may be a missing subscription, which the app can't reliably tell from a network error).
- **Try the demo tapes while signed in** enters try mode with the preview player as for a signed-out visitor. Differences (my calls): the top-right pill stays **Sign out**; the end-of-tape card is not shown; no Connect button. Reloading lands on the friendly screen again (sign-in still wins), so a visitor who has since added music sees their tapes.
- Signed-in playback is unchanged: the demo is still played by the preview player, never by MusicKit.

### Demo tapes
- 8 tapes, one per Kassette genre, each from one Apple chart genre in the `us` storefront, 50 songs (one page). Proposed mapping (verify IDs against `GET /v1/catalog/us/genres` while building):

  | Tape | Apple chart genre |
  |---|---|
  | Rock | Rock (21) |
  | Hip-Hop | Hip-Hop/Rap (18) |
  | Electronic | Electronic (7) |
  | Reggae | Reggae (24) |
  | Classical | Classical (5) |
  | Folk | Singer/Songwriter (10) (my call: Apple has no top-level Folk chart; Singer/Songwriter is closest) |
  | Jazz | Jazz (11) |
  | Pop | Pop (14) |
- Charts are fetched fresh on each try-mode start (8 requests in parallel). A tape whose chart fails or comes back empty is left out; if every chart fails, show an error card with a Retry button and the Connect button.
- **Track fields:** `id` = catalog song id (can't collide with library `i.…` ids), `catalogId` = same, name / artist / album / `genreNames` / artwork from the chart response, plus a new optional `previewUrl`. **`durationInMillis` = 30 000** (my call): everything that shows or sums durations (LCD, tape packs) then matches what actually plays.
- A song charting in two genres appears on both tapes; that's fine.

### Preview player (the stand-in)
- A new module (e.g. `services/previewPlayer.ts`) implementing the slice of `MusicKit.MusicKitInstance` the app uses: `setQueue({ items })`, `play()`, `pause()`, `stop()`, `seekToTime()`, `volume`, `currentPlaybackTime`, `currentPlaybackDuration`, `playbackState`, `nowPlayingItem`, `queue { items, position }`, and `addEventListener` / `removeEventListener` for `playbackStateDidChange` and `nowPlayingItemDidChange`. `getMusicKitInstance()` returns it in try mode, so the call sites stay as they are.
- A `PlaybackStates` constant that doesn't need `window.MusicKit`, used by `CassettePlayer` in both modes.
- **State sequence the deck expects** (mirror MusicKit):
  - Play from stopped: `loading` (or `waiting`) → `playing`.
  - Pause → `paused`; resume → `playing`; stop → `stopped`; buffering mid-track → `waiting` → `playing`.
  - A track ends with more in the queue window: advance, fire `nowPlayingItemDidChange`, then `loading` → `playing`.
  - The last track of the window ends: `completed` (`CassettePlayer` then loads the next 20-track window via `playQueueFrom`; at the tape's end nothing follows and the end-of-tape card appears).
- **One `<audio>` element** with `crossOrigin = 'anonymous'`, attached to the DOM. The existing FF (`playbackRate = 8`), rewind (mute + seek on release) and `useAudioFilter` (LO/MID/HI) must act on it. Today they find "the" element with `document.querySelector('audio')`; how they reach this one is the builder's call, as long as signed-in behaviour is unchanged.
- **Real VU meter in try mode:** an `AnalyserNode` on the same Web Audio graph drives the existing meter (bars + dB gauge) from the actual signal. Signed-in mode keeps the simulation (DRM).
- `playQueueFrom` / `queueWindowIds` require entries in `rawItemCache`; demo tracks need MediaItem-shaped entries there (or an equivalent path) so the existing window logic runs unchanged.
- Media Session handlers already wired in `CassettePlayer` keep working.

### Analysis
- Same pipeline and passes: the inserted tape first, the other demo tapes in the background (`allTracks` = the ~400 demo tracks).
- **Preview URLs come from the chart response**, so no lookup request is needed; nothing in the try-mode analysis path may call `music.api`.
- Results are cached in the same IndexedDB, under catalog ids. A returning visitor's filters unlock at once for songs already measured. If that visitor later signs in, the demo entries stay in the cache: the sliders rank within the inserted tape so they're unaffected; the library-wide normalizer (loading-screen LCD only) would include them, which is acceptable (known audit item K3).
- Filters unlock after 5 analysed tracks of the inserted tape, a few seconds on a typical laptop.

### Visible differences from signed-in mode
- A small **PREVIEW** tag on the deck's LCD so 0:30 tracks read as intended.
- The Connect pill, the Get Apple Music link and the end-of-tape card (above).
- Nothing else changes: same carousel, tapes, deck, filters and subgenre picker.

## Left to the builder
Module boundaries; how demo items enter `rawItemCache`; how FF / rewind / the filter reach the preview element; exact event timing; chart error handling details; whether to cache charts in `sessionStorage`; `LoadingScreen` copy wiring; how `?try` is parsed and kept on reload; the PREVIEW tag's exact look (match the LCD's Kode Mono style).

## Verification
- `npm run lint` + `npm run build`.
- Live check signed out. Port 5173 holds Benjamin's sign-in, so test try mode on another origin (a second port or a private window), and confirm signed-in mode on 5173 is unchanged.
- Push the branch for a Vercel preview to check real-network loading (charts, previews, images).
- Browsers: desktop Chrome and desktop Safari (Safari is where routing a media element through Web Audio and 8× playback most often differ). Phones are gated, so iOS Safari only needs the card to show.
- Checklist: sign-in screen shows the try button; `/?try` works and survives reload; 8 tapes with real songs; insert, play, pause, stop, next/previous, FF, rewind, eject; LO/MID/HI audible; VU meter follows the music; filters unlock within seconds and re-order the queue; subgenres list real genres; tape end shows the card; Connect leads through Apple's sign-in into the signed-in app; no Apple sign-in popup before clicking Connect; a phone-sized touch viewport gets the "bigger screen" card; a signed-in account with an empty library gets the friendly screen and can play the demo tapes (simulate by forcing zero cassettes in dev).
