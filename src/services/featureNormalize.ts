/**
 * Library-relative feature normalization + slider composition.
 *
 * The cache stores RAW per-track components (see featureCache.TrackFeatures).
 * Each component is normalized to its PERCENTILE RANK within the user's own
 * analyzed library (0 = lowest, 100 = highest), then the three slider values
 * are composed as weighted blends of percentiles, re-ranked into percentiles:
 *
 *   pace   = P(bpm)
 *   energy = R(0.45·P(loudness) + 0.30·P(spectralFlux) − 0.25·P(dynamicComplexity))
 *   mood   = R(0.55·P(modeScore) + 0.25·P(danceability) + 0.20·P(centroidHz))
 *
 * (R = percentile among all tracks' blends.) Blending percentiles (not raw
 * values) keeps units comparable, and because the blend happens here — not in
 * the analysis worker — the weights can be re-tuned without re-analyzing.
 *
 * A record from an older schema that lacks a component (no spectralFlux yet,
 * until the analysis passes top it up) uses its FALLBACK component's
 * percentile in that slot (onsetRate), i.e. the pre-flux Energy formula.
 */
import type { TrackFeatures } from './featureCache'

export interface NormalizedFeatures {
  pace: number   // 0–100 percentile of BPM across the library
  energy: number // 0–100 drive/intensity blend (loudness + activity + dense, compressed dynamics)
  mood: number   // 0–100 sad→happy blend (major/minor mode + groove + brightness)
}

export interface FeatureNormalizer {
  /** Number of analyzed tracks the distribution was built from. */
  count: number
  normalize: (f: TrackFeatures) => NormalizedFeatures
}

// Signed weights (the blends are re-ranked, so only relative size and sign
// matter). DynamicComplexity is the average deviation from the overall
// loudness: HIGH for wide-dynamic music (classical, acoustic, jazz), LOW for
// dense, compressed masters (metal, EDM, modern pop) — so it counts AGAINST
// energy. With a + sign it put O Fortuna and Ride of the Valkyries at the very
// bottom; on 52 labelled clips Energy AUC went 0.75 → 0.86 with the sign flipped
// (0.84 with DC dropped). See docs/audits/2026-11-27-mixtape-filters-audit.md A1.
//
// Spectral flux replaced onset rate in the busy-ness slot: it is level-
// independent and the strongest single Energy signal measured (AUC 0.93 vs
// 0.79); Energy AUC went 0.86 → 0.90 on the same clips (audit A5, Batch 4).
export const ENERGY_WEIGHTS = { loudness: 0.45, spectralFlux: 0.3, dynamicComplexity: -0.25 } as const
// Mood leans on major/minor mode, the one stored signal that separates happy
// from sad once energy is taken out: comparing 12 happy-but-calm with 8
// sad-but-intense clips, mode scored AUC 0.80, while brightness (formerly 45%)
// scored 0.47 and danceability 0.49 — they mostly track energy. Old weights:
// 0.60 on that split and 0.47 correlation with Energy (a second Energy
// slider); these: 0.77 and 0.19. See the audit, A2.
export const MOOD_WEIGHTS = { modeScore: 0.55, danceability: 0.25, centroidHz: 0.2 } as const

const COMPONENTS = ['bpm', 'loudness', 'onsetRate', 'dynamicComplexity', 'centroidHz', 'modeScore', 'danceability', 'spectralFlux'] as const
type Component = (typeof COMPONENTS)[number]

// Optional components (added by a later schema) → the stored component whose
// percentile stands in for them on records that don't have them yet.
const FALLBACK: Partial<Record<Component, Component>> = { spectralFlux: 'onsetRate' }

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
 * Mid-rank percentile (0–100, unrounded) of `v` in an ascending-sorted array:
 * ((count < v) + (count ≤ v)) / 2 / n × 100. Tied values (integer BPMs,
 * mostly) land in the middle of their tie block; ranking them at its top
 * biased common tempos upward by half the block.
 */
function rank(sorted: Float64Array, v: number): number {
  const n = sorted.length
  if (n <= 1) return 50 // not enough data to rank — treat as neutral
  const le = countBelow(sorted, v, true)
  // Second search only when v is tied (continuous features almost never are).
  const lt = le > 0 && sorted[le - 1] === v ? countBelow(sorted, v, false) : le
  return ((lt + le) / 2 / n) * 100
}

type WeightList = readonly (readonly [Component, number])[]
const ENERGY_LIST = Object.entries(ENERGY_WEIGHTS) as unknown as WeightList
const MOOD_LIST = Object.entries(MOOD_WEIGHTS) as unknown as WeightList

/** A track's percentile for component `c`, or its fallback's when it lacks `c`. */
function componentRank(sorted: Record<Component, Float64Array>, f: TrackFeatures, c: Component): number {
  const v = f[c]
  if (v !== undefined) return rank(sorted[c], v)
  const fb = FALLBACK[c]
  return fb ? rank(sorted[fb], f[fb] as number) : 50
}

/** Weighted sum of one track's component percentiles (same summation order as blendAll). */
function blend(list: WeightList, sorted: Record<Component, Float64Array>, f: TrackFeatures): number {
  let s = 0
  for (let k = 0; k < list.length; k++) s += list[k][1] * componentRank(sorted, f, list[k][0])
  return s
}

/**
 * rank() of every entry of `values` (whose sorted copy is `sorted`) in one
 * scan of the tie blocks instead of n binary searches — same arithmetic, so
 * the results are identical to rank(). Missing values (NaN, left out of
 * `sorted`) come back as NaN.
 */
function rankAll(sorted: Float64Array, values: Float64Array): Float64Array {
  const n = sorted.length
  const midRank = new Map<number, number>()
  for (let a = 0; a < n; ) {
    let b = a + 1
    while (b < n && sorted[b] === sorted[a]) b++
    midRank.set(sorted[a], n <= 1 ? 50 : ((a + b) / 2 / n) * 100)
    a = b
  }
  const out = new Float64Array(values.length)
  for (let i = 0; i < values.length; i++) out[i] = midRank.get(values[i]) ?? NaN
  return out
}

/** Every track's blend at once (the build's hot path; same summation order as blend()). */
function blendAll(list: WeightList, sorted: Record<Component, Float64Array>, values: Record<Component, Float64Array>, n: number): Float64Array {
  const out = new Float64Array(n)
  for (let k = 0; k < list.length; k++) {
    const [c, w] = list[k]
    const ranks = rankAll(sorted[c], values[c])
    const fb = FALLBACK[c]
    const fbRanks = fb && sorted[c].length < n ? rankAll(sorted[fb], values[fb]) : null
    for (let i = 0; i < n; i++) {
      const r = ranks[i]
      out[i] += w * (r === r ? r : fbRanks ? fbRanks[i] : 50) // r !== r: NaN, component missing
    }
  }
  return out
}

/**
 * Build a normalizer from the current set of analyzed features: one numeric
 * typed-array sort per component, then the Energy and Mood blends of every
 * track, sorted too. Call sites should use getNormalizer(), which builds it
 * once per featuresMap.
 *
 * Energy and Mood are RE-RANKED: a track's value is the percentile of its
 * blend among all tracks' blends. A weighted average of three percentiles
 * crowds toward the middle (sd ~17 vs 29 for a single percentile; almost no
 * track reached 85+ or 15−), which left the slider ends empty and let Pace
 * distances outweigh Energy/Mood ones in multi-slider sorts. Re-ranked, all
 * three sliders are uniform 0–100 — and only the weights' relative sizes and
 * signs matter.
 */
export function buildNormalizer(featuresMap: Map<string, TrackFeatures>): FeatureNormalizer {
  return buildNormalizerFrom(featuresMap.values())
}

/** buildNormalizer over any set of features (e.g. one tape's tracks). */
function buildNormalizerFrom(features: Iterable<TrackFeatures>): FeatureNormalizer {
  const list: TrackFeatures[] = []
  for (const f of features) if (!f.unanalyzable) list.push(f) // tombstones carry zeroed sentinels, not data
  const n = list.length
  const values = {} as Record<Component, Float64Array>
  for (const c of COMPONENTS) values[c] = new Float64Array(n)
  let i = 0
  for (const f of list) {
    if (f.unanalyzable) continue
    for (const c of COMPONENTS) values[c][i] = f[c] ?? NaN // NaN: an optional component this record lacks
    i++
  }
  // Each component's distribution holds only the records that have it.
  const sorted = {} as Record<Component, Float64Array>
  for (const c of COMPONENTS) sorted[c] = values[c].filter((v) => v === v).sort()

  const energyBlends = blendAll(ENERGY_LIST, sorted, values, n).sort()
  const moodBlends = blendAll(MOOD_LIST, sorted, values, n).sort()

  return {
    count: n,
    normalize: (f: TrackFeatures): NormalizedFeatures => ({
      pace: Math.round(rank(sorted.bpm, f.bpm)),
      energy: Math.round(rank(energyBlends, blend(ENERGY_LIST, sorted, f))),
      mood: Math.round(rank(moodBlends, blend(MOOD_LIST, sorted, f))),
    }),
  }
}

// "Free tempo": below this many onsets per second the excerpt has no steady
// beat (ambient, solo rubato, beatless intros), and any BPM read from it is
// noise — e.g. Jon Hopkins' "Nightjar" preview: 0.87 onsets/s, read as 139 BPM
// with no onset periodicity at 139 (published ~89). Every rhythmic clip in the
// audit's set had ≥ 2.6/s; below 1.5 were only Adagio for Strings, An Ending
// (Ascent), Nightjar and Gymnopédie No. 1. Uses the stored onsetRate, so no
// re-analysis.
export const FREE_TEMPO_ONSET_RATE = 1.5

/** True when the track's BPM is meaningless (no steady beat in its preview). */
export function isFreeTempo(f: TrackFeatures): boolean {
  return !f.unanalyzable && f.onsetRate < FREE_TEMPO_ONSET_RATE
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

// Per-tape normalizers, keyed by featuresMap identity, then by the tape's track
// list identity (cassette.tracks — stable until the library is reloaded).
const tapeMemo = new WeakMap<Map<string, TrackFeatures>, WeakMap<readonly { id: string }[], FeatureNormalizer>>()

/**
 * The normalizer ranked within ONE tape's analyzed tracks, so Pace/Energy/Mood
 * 0–100 span that tape (library-wide, a calm tape like Classical used only the
 * bottom of the Energy slider and most positions matched nothing). Used by the
 * slider sort, the slider markers and the LCD while a tape is inserted; the
 * loading screen (no tape) keeps the library-wide getNormalizer().
 */
export function getTapeNormalizer(featuresMap: Map<string, TrackFeatures>, tapeTracks: readonly { id: string }[]): FeatureNormalizer {
  let byTape = tapeMemo.get(featuresMap)
  if (!byTape) {
    byTape = new WeakMap()
    tapeMemo.set(featuresMap, byTape)
  }
  let n = byTape.get(tapeTracks)
  if (!n) {
    const feats: TrackFeatures[] = []
    for (const t of tapeTracks) {
      const f = featuresMap.get(t.id)
      if (f) feats.push(f)
    }
    n = buildNormalizerFrom(feats)
    byTape.set(tapeTracks, n)
  }
  return n
}
