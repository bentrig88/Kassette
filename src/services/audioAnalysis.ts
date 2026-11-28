/**
 * Pure audio feature extraction on raw mono PCM (Float32Array), running inside
 * the analysis Web Worker via Essentia.js (WASM port of the Essentia MIR
 * library). Returns RAW measurements; absolute 0–100 scaling happens
 * library-relative in featureNormalize.ts.
 *
 * bpm           — RhythmExtractor2013 (multifeature or degara), clamped to 50–200
 * bpmConfidence — RhythmExtractor2013 confidence rescaled to 0–1 (raw 0–5.32)
 * Raw components (loudness, onsetRate, dynamicComplexity, centroidHz,
 * modeScore, danceability, spectralFlux) are stored per track; the Energy/Mood slider
 * values are composed from library percentiles in featureNormalize.ts, so
 * blend weights can be re-tuned without re-analysis.
 *
 * Expects 44100 Hz input: RhythmExtractor2013 has no sampleRate param and
 * assumes 44100 (analysisShared's ANALYSIS_RATE matches).
 */
import Essentia from 'essentia.js/dist/essentia.js-core.es.js'
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js'
import { FEATURE_SCHEMA, recordMethod, recordSchema } from './featureCache'
import type { TrackFeatures } from './featureCache'
import { spectralFlux } from './spectralFlux'

// RhythmExtractor2013 'multifeature' confidence is on a 0–5.32 scale.
const CONFIDENCE_MAX = 5.32

// One Essentia instance per worker, created lazily and reused. The WASM module
// is base64-embedded in the ES build and instantiates synchronously, but keep
// the factory-vs-object handling in case a future version changes shape.
let essentiaPromise: Promise<Essentia> | null = null
function getEssentia(): Promise<Essentia> {
  if (!essentiaPromise) {
    essentiaPromise = (async () => {
      const wasm =
        typeof EssentiaWASM === 'function'
          ? await (EssentiaWASM as () => Promise<unknown>)()
          : EssentiaWASM
      return new Essentia(wasm)
    })()
  }
  return essentiaPromise
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

export type RhythmMethod = 'multifeature' | 'degara'

// What each schema bump added: step N computes the components schema N
// introduced (see FEATURE_SCHEMA). A full analysis runs every step; topping up
// an older record runs only the steps after its schema.
type SchemaStep = (essentia: Essentia, data: Float32Array, sampleRate: number) => Partial<TrackFeatures>
const SCHEMA_STEPS: Record<number, SchemaStep> = {
  2: (_essentia, data) => ({ spectralFlux: spectralFlux(data) }),
}

function runSchemaSteps(essentia: Essentia, data: Float32Array, sampleRate: number, fromSchema: number): Partial<TrackFeatures> {
  const out: Partial<TrackFeatures> = {}
  for (let s = fromSchema + 1; s <= FEATURE_SCHEMA; s++) Object.assign(out, SCHEMA_STEPS[s]?.(essentia, data, sampleRate))
  return out
}

/**
 * Analyzes raw mono 44.1 kHz PCM and returns raw BPM / energy / mood measurements.
 *
 * `method` picks the RhythmExtractor2013 flavor. Both passes use 'degara'
 * (~0.57 s per 30 s clip end to end, NO confidence — the field is omitted).
 * 'multifeature' (~1.83 s, returns a confidence) is kept for experiments: on
 * 36 known-tempo preview clips it was no more accurate (75% vs 72% exact BPM,
 * both ~17% octave errors) and its confidence didn't flag the octave errors.
 *
 * `prev`: an outdated record (isOutdated) to top up instead: only the
 * components added since its schema are computed, everything else is kept.
 */
export async function analyzePCM(
  id: string,
  data: Float32Array,
  sampleRate: number,
  method: RhythmMethod = 'degara',
  prev?: TrackFeatures,
): Promise<TrackFeatures> {
  const essentia = await getEssentia()
  if (prev && !prev.unanalyzable) {
    return {
      ...prev,
      ...runSchemaSteps(essentia, data, sampleRate, recordSchema(prev)),
      schema: FEATURE_SCHEMA,
      method: recordMethod(prev),
    }
  }
  const signal = essentia.arrayToVector(data)
  try {
    // ── BPM + confidence ────────────────────────────────────────
    const rhythm = essentia.RhythmExtractor2013(signal, 208, method, 40)
    rhythm.ticks.delete()
    rhythm.estimates.delete()
    rhythm.bpmIntervals.delete()
    const bpm = Math.round(Math.min(200, Math.max(50, rhythm.bpm)))
    // degara always reports 0 — omit the field rather than store a false
    // "no confidence" (the sort treats absent as fully confident).
    const bpmConfidence = method === 'multifeature' ? clamp01(rhythm.confidence / CONFIDENCE_MAX) : undefined

    // ── Raw components (percentile-ranked + blended in featureNormalize) ──
    const loudness = essentia.Loudness(signal).loudness

    const onsets = essentia.OnsetRate(signal)
    onsets.onsets.delete()
    const onsetRate = onsets.onsetRate

    const dynamicComplexity = essentia.DynamicComplexity(signal).dynamicComplexity

    const { scale, strength } = essentia.KeyExtractor(signal)
    const modeScore = clamp01(scale === 'major' ? 0.5 + 0.5 * strength : 0.5 - 0.5 * strength)

    const centroidHz = essentia.SpectralCentroidTime(signal, sampleRate).centroid

    const dance = essentia.Danceability(signal)
    dance.dfa.delete()
    const danceability = dance.danceability

    return {
      id, schema: FEATURE_SCHEMA, method, bpm, bpmConfidence, loudness, onsetRate,
      dynamicComplexity, centroidHz, modeScore, danceability,
      ...runSchemaSteps(essentia, data, sampleRate, 1),
      analyzedAt: Date.now(),
    }
  } finally {
    signal.delete()
  }
}
