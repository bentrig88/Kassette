/**
 * Library-relative feature normalization + slider composition.
 *
 * The cache stores RAW per-track components (see featureCache.TrackFeatures).
 * Each component is normalized to its PERCENTILE RANK within the user's own
 * analyzed library (0 = lowest, 100 = highest), then the three slider values
 * are composed as weighted blends of percentiles:
 *
 *   pace   = P(bpm)
 *   energy = 0.45·P(loudness) + 0.30·P(onsetRate) + 0.25·P(dynamicComplexity)
 *   mood   = 0.45·P(centroidHz) + 0.30·P(modeScore) + 0.25·P(danceability)
 *
 * Blending percentiles (not raw values) keeps units comparable, and because
 * the blend happens here — not in the analysis worker — the weights can be
 * re-tuned without re-analyzing the library.
 */
import type { TrackFeatures } from './featureCache'

export interface NormalizedFeatures {
  pace: number   // 0–100 percentile of BPM across the library
  energy: number // 0–100 drive/intensity blend (loudness + activity + dynamics)
  mood: number   // 0–100 sad→happy blend (brightness + mode + groove)
}

export interface FeatureNormalizer {
  /** Number of analyzed tracks the distribution was built from. */
  count: number
  normalize: (f: TrackFeatures) => NormalizedFeatures
}

export const ENERGY_WEIGHTS = { loudness: 0.45, onsetRate: 0.3, dynamicComplexity: 0.25 } as const
export const MOOD_WEIGHTS = { centroidHz: 0.45, modeScore: 0.3, danceability: 0.25 } as const

const COMPONENTS = ['bpm', 'loudness', 'onsetRate', 'dynamicComplexity', 'centroidHz', 'modeScore', 'danceability'] as const
type Component = (typeof COMPONENTS)[number]

/** Number of entries in ascending-sorted `sorted` that are < v (strict) or ≤ v. */
function countBelow(sorted: Float64Array, v: number, orEqual: boolean): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (orEqual ? sorted[mid] <= v : sorted[mid] < v) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * Mid-rank percentile of `v` in an ascending-sorted array:
 * ((count < v) + (count ≤ v)) / 2 / n × 100. Tied values (integer BPMs,
 * mostly) land in the middle of their tie block; ranking them at its top
 * biased common tempos upward by half the block.
 */
function percentile(sorted: Float64Array, v: number): number {
  const n = sorted.length
  if (n <= 1) return 50 // not enough data to rank — treat as neutral
  return Math.round(((countBelow(sorted, v, false) + countBelow(sorted, v, true)) / 2 / n) * 100)
}

/**
 * Build a normalizer from the current set of analyzed features: one numeric
 * typed-array sort per component (~3× faster than a comparator sort, but still
 * ~4 ms at 10k tracks). Call sites should use getNormalizer(), which builds it
 * once per featuresMap.
 */
export function buildNormalizer(featuresMap: Map<string, TrackFeatures>): FeatureNormalizer {
  let n = 0
  for (const f of featuresMap.values()) if (!f.unanalyzable) n++ // tombstones carry zeroed sentinels, not data
  const sorted = {} as Record<Component, Float64Array>
  for (const c of COMPONENTS) sorted[c] = new Float64Array(n)
  let i = 0
  for (const f of featuresMap.values()) {
    if (f.unanalyzable) continue
    for (const c of COMPONENTS) sorted[c][i] = f[c]
    i++
  }
  for (const c of COMPONENTS) sorted[c].sort()

  const P = (c: Component, f: TrackFeatures) => percentile(sorted[c], f[c])

  return {
    count: n,
    normalize: (f: TrackFeatures): NormalizedFeatures => ({
      pace: P('bpm', f),
      energy: Math.round(
        ENERGY_WEIGHTS.loudness * P('loudness', f) +
        ENERGY_WEIGHTS.onsetRate * P('onsetRate', f) +
        ENERGY_WEIGHTS.dynamicComplexity * P('dynamicComplexity', f),
      ),
      mood: Math.round(
        MOOD_WEIGHTS.centroidHz * P('centroidHz', f) +
        MOOD_WEIGHTS.modeScore * P('modeScore', f) +
        MOOD_WEIGHTS.danceability * P('danceability', f),
      ),
    }),
  }
}

// One normalizer per featuresMap identity. The store replaces the Map on every
// analysis update, so the Map itself is the cache key; old Maps (and their
// normalizers) are garbage-collected with it.
const memo = new WeakMap<Map<string, TrackFeatures>, FeatureNormalizer>()

/**
 * The normalizer for `featuresMap`, built at most once per Map. Shared by the
 * slider sort (every tick of a drag), the slider auto-snap, the LCD and the
 * loading screen — previously each rebuilt it (applyAll on every tick: ~12 ms
 * at 10k tracks).
 */
export function getNormalizer(featuresMap: Map<string, TrackFeatures>): FeatureNormalizer {
  let n = memo.get(featuresMap)
  if (!n) {
    n = buildNormalizer(featuresMap)
    memo.set(featuresMap, n)
  }
  return n
}
