import type { AudioQuality } from '../types/music'

/**
 * Tape character per LO / MID / HI: HI is clean (no change), MID a light
 * touch, LO clear hiss and wobble. Tuned by ear; see
 * docs/superpowers/specs/2026-11-28-tape-sound-vu-design.md.
 */

/** Hiss gain on band-limited white noise, × the volume knob (≈ −30 / −40 dB). */
export const HISS_GAIN: Record<AudioQuality, number> = { lo: 0.03, mid: 0.01, hi: 0 }

/** Speed wobble depth as a fraction of normal speed: wow (slow) + flutter (fast). */
export const WOBBLE: Record<AudioQuality, { wow: number; flutter: number }> = {
  lo:  { wow: 0.0025, flutter: 0.0006 },
  mid: { wow: 0.00125, flutter: 0.0003 },
  hi:  { wow: 0, flutter: 0 },
}

/** Off when the listening test finds that speed changes glitch Apple's stream. */
export const TAPE_WOBBLE_ENABLED = true

const WOW_HZ = 0.6
const WOW2_HZ = 0.23  // a slower second component so the wow never sounds metronomic
const WOW2_WEIGHT = 0.37
const FLUTTER_HZ = 7

/** Playback rate at time t (seconds) for a quality: 1 ± wow ± flutter, mean 1. */
export function wobbleRate(tSeconds: number, q: AudioQuality): number {
  const { wow, flutter } = WOBBLE[q]
  if (wow === 0 && flutter === 0) return 1
  const w = (Math.sin(2 * Math.PI * WOW_HZ * tSeconds)
    + WOW2_WEIGHT * Math.sin(2 * Math.PI * WOW2_HZ * tSeconds + 1.1)) / (1 + WOW2_WEIGHT)
  return 1 + wow * w + flutter * Math.sin(2 * Math.PI * FLUTTER_HZ * tSeconds)
}
