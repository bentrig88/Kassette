/**
 * The signed-in VU meter's motion. Apple's DRM blocks real audio analysis, so
 * the gauge is driven by the playing track's analysed tempo and Energy: it
 * bobs at the tempo (the beat's phase is unknowable — the analysed preview is
 * an unknown 30 s of the song) through VU-style ballistics, harder on
 * high-Energy tracks, and drifts in slow swells on beatless (free-tempo) ones.
 */

export interface VuMusic {
  /** Detected tempo; null = free tempo (no steady beat). */
  bpm: number | null
  /** 0–100, within the inserted tape. */
  energy: number
}

/** For tracks not analysed yet (or unanalysable). */
export const VU_DEFAULT: VuMusic = { bpm: 100, energy: 50 }

const BPM_MIN = 50
const BPM_MAX = 200
const PULSE_DECAY = 0.12 // s
const ATTACK_TAU = 0.08 // s
const RELEASE_TAU = 0.25 // s
const JITTER = 0.03
const JITTER_HZ = 20

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/** Deterministic pseudo-random in [0, 1) for an integer. */
function hash(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

/** Where the gauge wants to be at time t (s) for this track: 0–1. */
export function vuTarget(tSeconds: number, m: VuMusic): number {
  const t = Number.isFinite(tSeconds) ? Math.max(0, tSeconds) : 0
  const e = (Number.isFinite(m.energy) ? clamp(m.energy, 0, 100) : VU_DEFAULT.energy) / 100
  let level = 0.35 + 0.35 * e

  if (m.bpm === null) {
    // Free tempo: slow swells, no beat.
    level += 0.12 * Math.sin(2 * Math.PI * 0.13 * t) + 0.06 * Math.sin(2 * Math.PI * 0.31 * t + 1.3)
  } else {
    const bpm = Number.isFinite(m.bpm) ? clamp(m.bpm, BPM_MIN, BPM_MAX) : (VU_DEFAULT.bpm as number)
    const period = 60 / bpm
    const beat = Math.floor(t / period)
    const sinceBeat = t - beat * period
    // Each beat a little different, every 4th a touch stronger: not a metronome.
    let swing = (0.10 + 0.25 * e) * (0.8 + 0.4 * hash(beat))
    if (beat % 4 === 0) swing *= 1.15
    level += swing * Math.exp(-sinceBeat / PULSE_DECAY)
  }

  level += JITTER * (2 * hash(Math.floor(t * JITTER_HZ) + 7919) - 1)
  return clamp(level, 0, 1)
}

/** One frame of VU ballistics: quick to rise, slower to fall. */
export function vuStep(level: number, target: number, dtSeconds: number): number {
  const from = Number.isFinite(level) ? level : 0
  const to = Number.isFinite(target) ? clamp(target, 0, 1) : 0
  const dt = Number.isFinite(dtSeconds) ? clamp(dtSeconds, 0, 0.25) : 0
  const tau = to > from ? ATTACK_TAU : RELEASE_TAU
  return clamp(from + (to - from) * (1 - Math.exp(-dt / tau)), 0, 1)
}
