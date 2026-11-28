# Side A / Side B and a tape counter: design (2026-11-28)

Proposal-list ideas #1 (Side A / Side B) and #2 (tape counter), designed together because the counter measures the side.

## Intent
A Kassette tape plays its whole genre as one endless shuffled mixtape (often hundreds of songs, many hours). Real cassettes have two sides; flipping the tape is a ritual that gives a listening session a shape. This brings that to the deck:
- Each tape plays in **45-minute sides** (like a C90). At the end of a side the deck stops with a clunk and you flip the tape, which turns over in the bay. Each flip plays the next 45 minutes of the mixtape.
- A **tape counter** (000–999) sits in the bottom-right corner of the deck, mirroring the Kassette logo. It ticks while playing, races during fast-forward and runs back during rewind, and has RESET and AUTO-REV (auto-reverse) controls.

Success: a session feels like playing a cassette. You hear a side, the deck clunks to a stop, and PLAY flips the tape. The counter and the 3D tape's packs always agree with where you are on the side.

## Goals
- **Sides along the mixtape (Benjamin: option A, "the tape keeps going").**
  - A side is the next stretch of the mixtape that fits in 45 minutes. Sides alternate A, B, A, B… with new music on each.
  - There's no 90-minute cap: your whole genre stays reachable.
- **A side never cuts a song.** It holds the consecutive songs, from its first, whose lengths add up to at most 45:00. It ends before the first song that wouldn't fit, leaving blank tape at the end. A single song longer than 45 minutes gets a side to itself.
- **Your position on the side** is the total length of the side's songs before the current one, plus the time into the current one. One number drives the counter, the 3D tape's packs and the end of the side.
  - **Skipping uses up tape.** NEXT moves the position like fast-forward, so skipping songs brings the side's end closer. The same goes for F.F and REWIND (rewind stays within the current song, as today).
- **End of a side:** the deck stops by itself after the side's last song, with a clunk.
  - The main screen shows the side's end: NOW column `END OF SIDE A` with a blinking `PRESS PLAY TO FLIP`; NEXT column headed `NEXT · SIDE B`, showing side B's first song (dimmed).
- **Flip with PLAY (Benjamin: option 1).** PLAY at the end of a side:
  1. The door opens.
  2. The 3D tape turns over in the bay (side B face forward).
  3. The door closes.
  4. Side B starts at its first song.
- **Auto-reverse.** When AUTO-REV is on, the end of a side runs the same flip by itself (no stop, no prompt) and keeps playing.
  - It's off by default, so people meet the flip at least once.
  - Its on/off state is remembered between visits, like the volume.
- **The counter (Benjamin: option A of the mockups, AUTO-REV right-aligned with the screen).**
  - **The screen** is a small dark screen in the main display's style (`#231e1e`, 4 px radius), 120 × 34.3 deck px, at deck coordinates left 688, top 465. That mirrors the logo (left 17, top 465, 120 × 34.3) about the deck body, whose visible width is about 825.
  - **What it shows:** on the left, `SIDE` (7 px, dim) above a big side letter (`A`/`B`, 15 px); on the right, three digit cells (17 px bold Kode Mono, each in a darker cell like a counter wheel).
  - **Above it**, in the deck's printed-label style (Kode Mono 700, about 9 px, black), a row as wide as the screen:
    - `RESET` aligned to the screen's left edge;
    - `AUTO-REV`, with a small round light, aligned to its right edge. The light is red and glowing when on, dark red when off.
  - **Both labels are real buttons** (keyboard-focusable; AUTO-REV is a toggle with `aria-pressed`). The counter has an accessible label, such as "Tape counter 047, side A".
- **How the counter counts.** It counts the current side like a real deck's counter:
  - 000 at the start of a side, about 700 at the side's full length (45:00 signed in; see try-it mode);
  - slightly faster at the start than the end, as the take-up reel fills (a square-root-shaped curve, matching the 3D packs).
  - It follows the position: PLAY ticks it up, F.F races it, REWIND runs it back, and NEXT/PREV spin it quickly to the new spot.
  - **Zeroing:** flipping the tape zeroes it, because each side is new music, so it always reads where you are on this side. RESET zeroes it at any point (to mark a spot). Going back past a RESET mark wraps below zero (999, 998…), like a real counter.
- **The 3D tape's packs wind per side, in today's direction as the viewer sees it, on both sides:** full on the right at the start of a side, wound onto the left at the side's full length. The reels (3D and the deck's 2D reels) turn as they do today. A side that ends early leaves the packs short of full, showing blank tape. After a flip, the full pack is on the right again, as a real flipped tape's would be. (The model is turned 180° on side B, so its own pack mapping and spin are mirrored there to keep this.)
- **Side B looks like side B:** the turned-over tape shows its side B face, with the same genre sticker carrying `B`.
- **Edges of a side:**
  - **NEXT** on a side's last song ends the side: the deck stops, the counter and packs move to the side's end, and the flip prompt shows.
  - **PREV** on a side's first song restarts that song. It never goes back to the previous side.
- **The mixtape runs out mid-side:** when the queue has no more songs, that side ends there, with the usual end-of-side state. The flip then starts the mixtape again from the top as a fresh shuffle, with the heard history cleared. The reshuffle happens when the side ends, so the NEXT column can already show the next side's first song, and it keeps the current subgenre selection and slider targets.
- **Try-it mode:** a side is half the demo tape's total length, rounded up so the tape makes exactly two sides (about 12½ minutes of 30-second previews), so visitors get exactly one flip.
  - **Scale:** the counter and the packs scale to that shorter side, so a demo side also ends near 700 with a full pack, not at about 260 with mostly blank tape. The side length is a parameter, not a fixed 45:00.
  - **After side B:** for signed-out visitors the existing "Hear full songs from your own library" card shows. "Keep listening" closes it and leaves the end-of-side state; PLAY then flips and starts the demo tape again as a fresh shuffle (the same rule as a signed-in mixtape running out). A signed-in visitor running the demo sees no card and gets the same flip.
- **Sounds reuse the deck's own** (no new audio):
  - the end-of-side clunk is the eject-button press;
  - the flip uses the door-opening sound, then the tape-inserting sound;
  - the motor stops at the end of a side, because the deck is stopped.

## Non-goals
- No new image or audio assets, and no Figma changes: the counter is built in CSS in the deck's existing style.
- **Flipping mid-side.** You flip only at the end of a side; EJECT works as today.
- **Remembering the side or counter across a reload or an eject.** Inserting a tape starts side A at 000, as today's fresh shuffle does.
- **A 90-minute cap or fixed track lists per side** (option B was declined).
- **A flip animation for the 2D (no-WebGL) fallback tape.** It changes sides without animating; the counter screen still shows the side.

## Anti-goals
- A side boundary that cuts a song, or the deck stopping mid-song.
- The counter, the packs and the end of the side disagreeing about where you are.
- Breaking the Mixtape Filters queue behaviour:
  - the live re-sort;
  - the `queueDirty` boundary re-sync;
  - heard history;
  - the "now refresh" before the first Play.
- Auto-reverse surprising someone, which is why it defaults to off.
- Any audible or visual hitch for people who never reach the end of a side.

## Constraints (from the code today)
- **Apple's player:** MusicKit is only ever given 20-song windows of our queue, via `playQueueFrom(tracks, startIndex)` in `services/appleMusic.ts`.
  - It fires `completed` at the end of a window, and the deck loads the next window from `currentTrackIndex + 1`.
  - `setQueue` then `play()`, never `stop()` in between (see CLAUDE.md).
- **Mid-play re-sorts** set `queueDirty`. They are reconciled at the next `nowPlayingItemDidChange` via `queueWindowIds` / `windowInSync`.
- **Try-it mode's `PreviewPlayer`** emits the same state numbers, including `completed` at a window's end, so window-based logic works there unchanged.
- **Song lengths:** every `Track` has `durationInMillis`. Signed-in lengths come from the library; demo ones are 30 000.
- **Playback state:** `playerStore` holds `currentTrackIndex`, `currentTime` (polled every 500 ms while playing), `duration`, `queuedTracks`, `baseQueue` and `playedIds`. `persist` saves only `volume` and `filters` (store `version: 2`). Auto-reverse joins them, which means a version bump and a migration that keeps the volume and filters.
- **The 3D bay tape** is `BayTape3D` (lazy, its own canvas, `frameloop` demand when idle). Its pack `progress` is today `(currentTrackIndex + within) / queuedTracks.length`, which becomes the side position ÷ 45:00. `TapeModel` already renders a side B face (`face('B')`, the same layout turned 180° about Y), but the genre sticker is only a decal on side A.
- **Sounds** come from `useButtonSFX` (reg/eject) and `useDoorSFX` (door open / tape insert), and the door animation from `doorAngle` in `CassettePlayer`.
- **No test runner.** The gates are lint, build and the `npm run check:*` scripts (Node type stripping). New pure logic, such as side boundaries and the counter curve, should be checkable that way.

## Approaches (decided: measure the side along the mixtape)
- **Measure the side along the mixtape by song lengths (chosen).** A side starts at a queue index and holds the songs that fit in 45:00. The deck only hands MusicKit the songs left on the current side, so playback stops by itself at the side's end (`completed` with the side over), and the deck shows the end state. When the filters reorder the upcoming songs, the side's end is recomputed. Skipping, F.F and rewind move the same position, so the counter, packs and side end always agree.
- **Count real listening time.** Simpler, but skipping wouldn't use tape, so the counter and packs would disagree with NEXT/PREV/F.F. It also can't know in advance which song is a side's last, so it couldn't stop before a song that won't fit. Rejected.
- **Plan fixed song lists per side at insert.** This breaks as soon as the filters reorder the upcoming songs, and re-planning it on each re-sort turns it back into the chosen approach. Rejected.

## How it fits together (decided)
- **Side state:**
  - the current side letter;
  - the side's first queue index;
  - whether the side has ended;
  - the counter's RESET mark;
  - the persisted auto-reverse flag.

  It's reset on insert and eject. The side's last index is derived from the current queue (and recomputed after any re-sort), not stored as a fixed list.
- **Windows never cross the side's end.** `playQueueFrom` clips its window at the side's last song, so MusicKit's own auto-advance can't run past the side, and a window ending early just means the side is over. The `queueDirty` re-sync and `windowInSync` compare against the same clipped window.
- **`completed`:** when there's no next song on the side, it becomes "side ended" rather than loading another window:
  - with auto-reverse off, the clunk and the end state;
  - with it on, the flip runs straight away.
- **PLAY while a side has ended runs the flip:**
  1. The door opens, with the door sound.
  2. The bay tape turns 180° about its vertical axis.
  3. The door closes, with the insert sound.
  4. The new side's first song starts, via `playQueueFrom`.

  The other transport buttons are ignored during the flip.
- **The counter is a pure function of the side position:** `counter(position) − counter(resetMark)`, wrapped to 000–999. It's shown on the new corner screen.
- **The main screen** gets an end-of-side state on `TrackScreen`, and the NEXT column's `NEXT · SIDE B` heading.

## Calls made after the builder review (Claude)
- **A side that has ended stays ended.** A filter change in the end state only changes what the next side starts with.
- **Stale windows past a side's end:** when the `queueDirty` re-sync would re-issue a window beyond the side's end, the side ends instead. (An empty window would otherwise leave the stale song playing.)
- **Auto-reverse in a hidden tab** (no animation frames): the flip happens without the animation.
- **A media-key play at the end of a side** runs the flip, like PLAY.
- **PREV in the end state** replays the side's last song; NEXT is ignored there.

## Left to the builder
- The counter curve's exact formula (it must hit about 000 at 0:00 and about 700 at the side's full length, square-root shaped, monotonic).
- The spin animation for NEXT/PREV jumps.
- The flip choreography timings (about 1.2 s overall; the existing door timings are 0.35 s each).
- Where the side state lives (`playerStore` fields, or a small store/hook beside it) and how the side's last index is computed and cached.
- How `playQueueFrom` learns the side's end.
- How side B's sticker texture is made (a `B` variant of the existing sticker canvas).
- The exact text sizes inside the counter screen, within the values above.
- How the 2D fallback shows side B.

## Verification
- **Checks** (`npm run check:*`) for the pure parts:
  - side boundaries: fits-in-45 rule, a song longer than 45:00, a queue that runs out, re-sort recomputation;
  - side position after NEXT/PREV;
  - the counter curve (000 at 0, about 700 at the side's full length, monotonic, RESET mark and wrap);
  - the try-it side length (exactly two sides for odd and even demo tapes);
  - the persisted-store migration.
- **Browser, signed out:**
  - Try-it mode: play through side A (use F.F/NEXT), then the end state and blinking prompt. PLAY flips (door, turn, door) and side B plays. After side B, the sign-up card shows; "Keep listening" then PLAY flips and restarts the demo.
  - AUTO-REV on: the flip happens by itself.
  - The counter follows PLAY/F.F/REWIND/NEXT/PREV/RESET.
  - The packs wind per side.
  - Reload keeps AUTO-REV but starts side A at 000.
- **Signed in on 5173 (Benjamin):** a real tape across a side boundary, including filters re-sorting mid-side, and STOP/PAUSE mid-side.
