# Tape sound character + a VU meter that follows the music: short design (2026-11-28)

## Intent
The signed-in deck should stop feeling simulated. Today the LO/MID/HI switch often does nothing (Apple's DRM blocks the low-pass filter in some browsers), and the VU meter's dB gauge sits pinned at the top whenever music plays (its random input always averages ≥ 0.25, which `sqrt(avg·4)` clamps to 1). After this change the switch always adds audible tape character, and the meter moves with each song.

## Goals
- **Tape hiss per setting:** HI clean (as today), MID a light hiss, LO a clear hiss. Generated noise in its own Web Audio context (like the motor sound), so DRM can't block it; follows the volume knob; runs while the tape runs (same condition as the motor: playing or loading).
- **Wow & flutter per setting (only if the listening test passes):** a slow speed wobble (wow) plus a fast faint one (flutter) on the playing `<audio>` element's `playbackRate`, with pitch-keeping off (`preservesPitch = false`, `webkitPreservesPitch` for Safari) so it is heard. HI none, MID subtle, LO clear. Side effect: signed-in fast-forward becomes the chipmunk sound.
- **VU meter, signed in (approach A, decided):** the gauge bobs at the track's detected tempo through VU-style ballistics (≈ 300 ms smoothing), harder on high-Energy tracks, gentle on calm ones, slow drifting swells on free-tempo (beatless) tracks. Its average level follows the track's loudness/Energy, so a quiet piece sits lower than a loud one.
- **Try-it mode** gets the same hiss and wobble; its meter keeps reading the real audio.

## Non-goals
- No real audio analysis signed in (DRM makes it impossible).
- No new image or audio assets, no Figma changes, no change to the existing low-pass filter chain.
- Beat-accurate meter motion: the analysed preview is an unknown 30 s of the song, so the beat phase is unknowable. Bobbing at the right tempo is the goal.

## Anti-goals
- Anything that makes the music itself sound broken: clicks, stutters, dropouts, drift out of sync with the LCD clock.
- Hiss loud enough to annoy at LO (clear, not overpowering).
- A meter that looks mechanical: a perfect metronome pulse with identical swings.
- Any audible change at HI.

## Approaches
**Tape sound (decided by Benjamin: 1).**
1. **Build the hiss and the meter now; the speed wobble only after a listening test on his signed-in deck.** Chosen: the wobble is the only part that could degrade his real music, so his ears approve it first.
2. Hiss only, no wobble. Safest, but hiss alone sounds like noise on top; the wobble is what reads as tape.
3. Hiss + wobble together without a test. Fastest, but a stutter on Apple's protected stream would only show up after the build.

**Meter (decided by Benjamin: A).** A: tempo pulses through VU ballistics, size from Energy (chosen). B: no tempo, level and liveliness from Energy/dynamics only (never visibly off-beat, but every song moves alike).

## The listening test (throwaway)
On port 5173, signed in: a dev-only console handle wobbles Apple's element at LO strength (wow ±0.25 % at ~0.6 Hz + flutter ±0.06 % at ~7 Hz, pitch-keeping off). Benjamin plays 2–3 songs and listens for clicks, stutter or dropouts, and checks the LCD clock stays right. **Pass** → the wobble ships as designed. **Fail** → it ships without the wobble (LO/MID keep their hiss), and the test handle is removed either way.

## Proposed values (my calls; tuned by ear with Benjamin)
- Hiss: pink-ish noise, band-limited ~2–12 kHz; LO about −30 dB under full volume, MID about −40 dB, HI off.
- Wobble: LO as in the test; MID half of it; HI none. While FF or rewind is held, the wobble pauses (FF's 8× wins), and resumes on release.
- Meter: unanalysed tracks get a gentle default (≈ 100 BPM, mid Energy) until their analysis arrives.

## Left to the builder
Noise generation details, modulation shape (sine vs. smoothed random), how the wobble shares `playbackRate` with FF, meter envelope maths, where the hiss/wobble code lives (a hook beside `useMotorSFX` is the natural spot).

## Verification
`npm run lint` + `npm run build`; then Benjamin's listening check on 5173 (signed in) and on a signed-out origin (try-it mode): HI unchanged; MID/LO hiss audible and following the volume knob; wobble clean (if it passed); meter bobbing in time-ish, bigger on loud songs, calm on quiet ones, drifting on beatless ones.
