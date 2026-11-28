import type { AudioQuality } from '../types/music'

/** Low-pass settings for the deck's LO / MID / HI tape-quality switch. */
export const CUTOFF: Record<AudioQuality, { frequency: number; Q: number }> = {
  lo:  { frequency: 1800, Q: 2.0 },
  mid: { frequency: 5500, Q: 1.2 },
  hi:  { frequency: 20000, Q: 0.7 },
}
