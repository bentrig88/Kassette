/**
 * One track's analysis, shared by the active-tape pass (usePreviewAnalysis)
 * and the background library pass (useBackgroundAnalysis): preview lookup →
 * fetch → decode → worker DSP → IndexedDB.
 */
import { fetchPreviewUrls, noPreviewReason } from '../services/appleMusic'
import type { PreviewLookup } from '../services/appleMusic'
import { analyzeAudioBuffer } from '../services/analysisClient'
import type { AnalysisPriority } from '../services/analysisClient'
import { getFeatures, setFeatures, makeTombstone, isOutdated } from '../services/featureCache'
import type { TrackFeatures } from '../services/featureCache'
import { getDecodeContext, beginAnalysis, endAnalysis } from './analysisShared'
import { mapPool } from './mapPool'
import type { Track } from '../types/music'

export interface AnalysisJob {
  track: Track
  /** Set for a top-up: the outdated record to complete (see isOutdated). */
  prev?: TrackFeatures
}

/**
 * What is left to do for `tracks`, in order: tracks never analyzed (not in
 * the cache) first, then outdated records to top up. `cached` = the ids in
 * IndexedDB; `known` = the in-memory records (for the schema check).
 */
export function planAnalysis(
  tracks: readonly Track[],
  cached: Set<string>,
  known: Map<string, TrackFeatures>,
): AnalysisJob[] {
  const fresh: AnalysisJob[] = []
  const topUps: AnalysisJob[] = []
  for (const track of tracks) {
    if (!cached.has(track.id)) {
      fresh.push({ track })
      continue
    }
    const prev = known.get(track.id)
    if (prev && isOutdated(prev)) topUps.push({ track, prev })
  }
  return fresh.concat(topUps)
}

interface JobOptions {
  /** Worker dispatch priority (the inserted tape is 'active'). */
  priority: AnalysisPriority
  /**
   * Read the cache first and skip a track covered in the meantime (the
   * background pass plans its list long before a lane reaches a track).
   */
  recheck?: boolean
}

/**
 * Runs one job and returns the record to put in the store (features or a
 * tombstone), or null when there is nothing to add: the catalog lookup failed
 * (retried later), another pass owns the track, or the clip couldn't be
 * fetched or decoded (retried next session).
 */
export async function runAnalysisJob(
  job: AnalysisJob,
  lookup: PreviewLookup,
  { priority, recheck = false }: JobOptions,
): Promise<TrackFeatures | null> {
  const { track } = job
  let prev = job.prev
  if (recheck) {
    const now = await getFeatures(track.id)
    if (now && !isOutdated(now)) return null
    if (now) prev = now
  }
  const url = lookup.urls.get(track.id)
  if (!url) {
    // A top-up whose preview has gone keeps its old record.
    if (prev) return null
    // No catalog entry / no preview clip: tombstone it, so it stops counting
    // toward "N/M analyzed" and isn't retried (until its TTL). Only when the
    // catalog ANSWERED: a failed lookup (offline, 429, expired token) stays
    // retryable, like fetch/decode errors.
    const reason = noPreviewReason(track, lookup)
    if (!reason) return null
    const tomb = makeTombstone(track.id, reason)
    await setFeatures(tomb).catch(() => {})
    return tomb
  }
  if (!beginAnalysis(track.id)) return null // another pass owns it
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const decoded = await getDecodeContext().decodeAudioData(await res.arrayBuffer())
    // degara on both passes: multifeature measured no more accurate at ~3× the
    // cost, and one method keeps BPMs consistent (the two disagreed by an
    // octave on ~10% of clips).
    const features = await analyzeAudioBuffer(track.id, decoded, 'degara', prev, priority)
    await setFeatures(features)
    return features
  } catch {
    return null // CORS, decode or worker error
  } finally {
    endAnalysis(track.id)
  }
}

// Catalog lookups take up to 300 ids per request.
const LOOKUP_CHUNK = 300

interface RunOptions extends JobOptions {
  concurrency: number
  shouldStop: () => boolean
  onResult: (f: TrackFeatures) => void
  /** Awaited before each track (the background pass waits for the active tape here). */
  beforeEach?: () => Promise<void>
  /**
   * Asked at every chunk boundary: jobs it returns true for go first (the
   * background pass favours the inserted or focused tape, whichever it is NOW).
   */
  favour?: () => ((job: AnalysisJob) => boolean) | null
}

const NO_ANSWER: PreviewLookup = { urls: new Map(), answered: new Set() }

/** Next chunk of `remaining` (mutated), favoured jobs first. */
function takeChunk(remaining: AnalysisJob[], favour: ((job: AnalysisJob) => boolean) | null | undefined): AnalysisJob[] {
  if (favour) {
    const first: AnalysisJob[] = []
    const rest: AnalysisJob[] = []
    for (const j of remaining) (favour(j) ? first : rest).push(j)
    remaining.length = 0
    for (const j of first) remaining.push(j)
    for (const j of rest) remaining.push(j)
  }
  return remaining.splice(0, LOOKUP_CHUNK)
}

/**
 * Runs `jobs` chunk by chunk (LOOKUP_CHUNK tracks), each chunk's catalog
 * lookup in flight while the previous chunk is analyzed. Analysis starts after
 * ONE lookup instead of after all of them (34 sequential requests at 10k
 * tracks), and a failed lookup only leaves its own chunk for next time.
 */
export async function runAnalysisJobs(jobs: AnalysisJob[], opts: RunOptions): Promise<void> {
  const remaining = jobs.slice()
  const lookupFor = (chunk: AnalysisJob[]) =>
    chunk.length > 0 ? fetchPreviewUrls(chunk.map((j) => j.track)).catch(() => NO_ANSWER) : Promise.resolve(NO_ANSWER)
  let chunk = takeChunk(remaining, opts.favour?.())
  let lookup = lookupFor(chunk)
  while (chunk.length > 0 && !opts.shouldStop()) {
    const current = chunk
    const currentLookup = await lookup
    if (opts.shouldStop()) return
    chunk = takeChunk(remaining, opts.favour?.())
    lookup = lookupFor(chunk) // prefetch the next chunk's previews
    await mapPool(current, opts.concurrency, async (job) => {
      if (opts.beforeEach) {
        await opts.beforeEach()
        if (opts.shouldStop()) return
      }
      const f = await runAnalysisJob(job, currentLookup, opts)
      if (f) opts.onResult(f)
    }, opts.shouldStop)
  }
}
